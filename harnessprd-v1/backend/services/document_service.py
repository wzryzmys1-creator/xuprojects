"""
Document Service - 文档生成与优化的业务逻辑服务
"""
import asyncio
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Mapping, Optional, Sequence

from langchain_core.messages import HumanMessage, SystemMessage

from services.conversation_service import format_form_data
from services.llm_factory import get_llm
from services.prompts import (
    API_DOCS_GENERATION_PROMPT,
    OPTIMIZE_DOCUMENT_PROMPT_TEMPLATE,
    PRD_GENERATION_PROMPT,
    PROMPTS_GENERATION_PROMPT,
    SYSTEM_PROMPT,
)

# 可选的文件模板目录：若存在同名 .md 则优先使用，否则回退到 prompts.py 常量
_TEMPLATE_DIR = Path(__file__).resolve().parent.parent / "templates"

# 模板来源：复用 services/prompts.py 中已有的常量，避免维护第二套提示词
_BUILTIN_TEMPLATES: Dict[str, str] = {
    "prd": PRD_GENERATION_PROMPT,
    "api_docs": API_DOCS_GENERATION_PROMPT,
    "prompts": PROMPTS_GENERATION_PROMPT,
    "optimize": OPTIMIZE_DOCUMENT_PROMPT_TEMPLATE,
}

# 长度保护（按字符数估算，不引入 tokenizer 依赖）
MAX_PROMPT_CHARS = 24000
MAX_HISTORY_CHARS = 8000
MAX_FORM_CHARS = 4000
MAX_DOCUMENT_CHARS = 12000
MAX_EXTRA_CHARS = 4000
MAX_MESSAGE_CHARS = 6000

_TRUNCATED_MARKER = "……[内容过长，已截断 {omitted} 字符，保留前60%与后40%]……"

_MISSING_FIELD_TEXT = "（见下方上下文）"

_ROLE_LABELS = {
    "user": "用户",
    "human": "用户",
    "assistant": "助手",
    "ai": "助手",
    "model": "助手",
    "system": "系统",
}

# 表单 id 与各模板占位符可能重合的字段，命中时直接填充模板
_TEMPLATE_FIELD_KEYS = {
    "product_name",
    "product_type",
    "target_users",
    "core_problem",
    "solution",
    "mvp_features",
    "user_goals",
    "business_model",
    "project_name",
    "project_background",
    "tech_stack",
    "target_audience",
}


def load_template(name: str) -> str:
    """
    加载文档生成模板。

    优先读取 backend/templates/<name>.md；文件不存在时回退到 prompts.py 中的常量。
    模板缺失或为空时抛出明确异常，不静默返回空字符串。

    Args:
        name: 模板名（prd / api_docs / prompts / optimize）

    Returns:
        非空模板字符串

    Raises:
        ValueError: 未知模板名
        RuntimeError: 模板文件为空或读取失败
    """
    if name not in _BUILTIN_TEMPLATES:
        raise ValueError(f"未知模板: {name}")

    template_path = _TEMPLATE_DIR / f"{name}.md"
    if template_path.is_file():
        try:
            content = template_path.read_text(encoding="utf-8").strip()
        except OSError as exc:
            raise RuntimeError(f"读取模板失败: {template_path} ({exc})") from exc
        if not content:
            raise RuntimeError(f"模板内容为空: {template_path}")
        return content

    template = _BUILTIN_TEMPLATES[name]
    if not isinstance(template, str) or not template.strip():
        raise RuntimeError(
            f"内置模板不可用: {name}（请检查 services/prompts.py 中的常量）"
        )
    return template


def _truncate(text: str, limit: int, label: str = "内容") -> str:
    """按字符数截断文本，保留首尾关键内容，并在截断处加显式标记。"""
    if limit <= 0 or len(text) <= limit:
        return text

    head_len = int(limit * 0.6)
    tail_len = limit - head_len
    omitted = len(text) - limit
    marker = _TRUNCATED_MARKER.format(omitted=omitted)
    return f"{text[:head_len]}\n\n{marker}\n\n{text[-tail_len:]}"


def _content_text(content: Any) -> str:
    """把消息 content（字符串 / 内容块列表 / 映射）统一转成纯文本。"""
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, Mapping):
        text = content.get("text")
        return text if isinstance(text, str) else ""
    if isinstance(content, (list, tuple)):
        parts: List[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, Mapping) and isinstance(block.get("text"), str):
                parts.append(block["text"])
        return "".join(parts)
    return str(content)


def format_conversation_history(
    messages: Optional[Sequence[Mapping[str, Any]]],
) -> str:
    """把历史消息转成「用户：… / 助手：…」的纯文本，空消息会被跳过。"""
    lines: List[str] = []
    for item in messages or []:
        role = str(item.get("role", "user")).strip().lower()
        if role == "system":
            continue
        text = _content_text(item.get("content")).strip()
        if not text:
            continue
        text = _truncate(text, MAX_MESSAGE_CHARS, "单条消息")
        lines.append(f"{_ROLE_LABELS.get(role, '用户')}：{text}")
    return "\n\n".join(lines)


def _render_field(value: Any) -> str:
    """把模板字段值渲染成简短文本（列表用「、」连接）。"""
    if value is None:
        return _MISSING_FIELD_TEXT
    if isinstance(value, (list, tuple, set)):
        rendered = [_render_field(item) for item in value]
        rendered = [item for item in rendered if item and item != _MISSING_FIELD_TEXT]
        return "、".join(rendered) if rendered else _MISSING_FIELD_TEXT
    if isinstance(value, Mapping):
        if not value:
            return _MISSING_FIELD_TEXT
        return "；".join(f"{key}：{_render_field(item)}" for key, item in value.items())
    text = str(value).strip()
    return text if text else _MISSING_FIELD_TEXT


def _template_fields(form_data: Optional[Mapping[str, Any]]) -> Dict[str, str]:
    """从表单数据中提取与模板占位符同名的字段。"""
    if not form_data:
        return {}
    return {
        key: _render_field(form_data[key])
        for key in _TEMPLATE_FIELD_KEYS
        if key in form_data
    }


def _format_template(template: str, fields: Optional[Mapping[str, Any]]) -> str:
    """填充模板占位符；未提供的占位符统一渲染为「见下方上下文」。"""

    class _Values(dict):
        def __missing__(self, key: str) -> str:
            return _MISSING_FIELD_TEXT

    try:
        return template.format_map(_Values(fields or {}))
    except (KeyError, ValueError) as exc:
        raise RuntimeError(f"模板占位符渲染失败: {exc}") from exc


def build_prompt(
    template_name: str,
    *,
    fields: Optional[Mapping[str, Any]] = None,
    messages: Optional[Sequence[Mapping[str, Any]]] = None,
    form_data: Optional[Mapping[str, Any]] = None,
    document_content: str = "",
    extra_context: str = "",
) -> str:
    """
    复用模板并拼接上下文，生成最终 prompt。

    上下文段落顺序：表单信息 → 对话历史 → 文档内容 → 补充上下文。
    每段先按各自上限截断，最后整体再受 MAX_PROMPT_CHARS 保护。

    Args:
        template_name: 模板名
        fields: 模板占位符取值
        messages: 对话历史
        form_data: 表单数据
        document_content: 已有 PRD / API 文档等正文
        extra_context: 额外补充说明

    Returns:
        拼接后的完整 prompt
    """
    template = load_template(template_name)
    merged_fields = dict(fields or {})
    for key, value in _template_fields(form_data).items():
        merged_fields.setdefault(key, value)

    sections: List[str] = [_format_template(template, merged_fields)]

    if form_data:
        form_text = _truncate(
            format_form_data(form_data), MAX_FORM_CHARS, "表单信息"
        )
        sections.append(f"## 表单信息\n{form_text}")

    history_text = format_conversation_history(messages)
    if history_text:
        sections.append(
            f"## 对话历史\n{_truncate(history_text, MAX_HISTORY_CHARS, '对话历史')}"
        )

    if document_content.strip():
        sections.append(
            "## 文档内容\n"
            f"{_truncate(document_content.strip(), MAX_DOCUMENT_CHARS, '文档内容')}"
        )

    if extra_context.strip():
        sections.append(
            f"## 补充上下文\n{_truncate(extra_context.strip(), MAX_EXTRA_CHARS, '补充上下文')}"
        )

    prompt = "\n\n".join(sections)
    return _truncate(prompt, MAX_PROMPT_CHARS, "Prompt")


class DocumentService:
    """文档服务类，处理 PRD / 接口文档 / 提示词套件的流式生成与文档优化"""

    def __init__(self, system_prompt: str = SYSTEM_PROMPT):
        self.system_prompt = system_prompt

    # ============ 底层流式调用 ============

    async def _stream_llm_text(self, prompt: str) -> AsyncIterator[str]:
        """
        调用 get_llm().astream 逐块产出文本。

        生成器被取消或提前关闭时，在 finally 中关闭底层模型流。
        """
        lc_messages = [
            SystemMessage(content=self.system_prompt),
            HumanMessage(content=prompt),
        ]
        stream = get_llm().astream(lc_messages)
        try:
            async for chunk in stream:
                text = _content_text(getattr(chunk, "content", chunk))
                if text:
                    yield text
        finally:
            close = getattr(stream, "aclose", None)
            if close is not None:
                await close()

    async def _run_document_stream(
        self,
        prompt: str,
        document_type: str,
        session_id: Optional[str] = None,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        统一的文档流式事件生成器。

        Yields:
            {"type": "message", "data": {"role": "assistant", "content": 增量文本}}
            {"type": "done", "data": {"document_type": ..., "content": 完整文本, "session_id": ...}}
            {"type": "error", "data": {"error": 错误信息}}
        """
        collected: List[str] = []
        try:
            async for text in self._stream_llm_text(prompt):
                collected.append(text)
                yield {
                    "type": "message",
                    "data": {"role": "assistant", "content": text},
                }
        except asyncio.CancelledError:
            # 客户端断开 / 任务取消必须向上传播
            raise
        except Exception as exc:
            yield {"type": "error", "data": {"error": str(exc)}}
            return

        yield {
            "type": "done",
            "data": {
                "document_type": document_type,
                "content": "".join(collected),
                "session_id": session_id,
            },
        }

    # ============ 文档生成 ============

    async def generate_prd_stream(
        self,
        messages: Optional[Sequence[Mapping[str, Any]]] = None,
        form_data: Optional[Mapping[str, Any]] = None,
        *,
        extra_context: str = "",
        session_id: Optional[str] = None,
    ) -> AsyncIterator[Dict[str, Any]]:
        """根据对话历史与表单信息流式生成 PRD。"""
        prompt = build_prompt(
            "prd",
            messages=messages,
            form_data=form_data,
            extra_context=extra_context,
        )
        async for event in self._run_document_stream(prompt, "prd", session_id):
            yield event

    async def generate_api_docs_stream(
        self,
        prd_content: str,
        *,
        messages: Optional[Sequence[Mapping[str, Any]]] = None,
        form_data: Optional[Mapping[str, Any]] = None,
        session_id: Optional[str] = None,
    ) -> AsyncIterator[Dict[str, Any]]:
        """根据 PRD 内容流式生成接口文档。"""
        if not prd_content or not prd_content.strip():
            yield {"type": "error", "data": {"error": "prd_content 不能为空"}}
            return

        prompt = build_prompt(
            "api_docs",
            messages=messages,
            form_data=form_data,
            document_content=prd_content,
            extra_context="以上 PRD 内容即为接口文档的输入依据，请据此推导接口。",
        )
        async for event in self._run_document_stream(prompt, "api_docs", session_id):
            yield event

    async def generate_prompts_stream(
        self,
        prd_content: str,
        *,
        api_docs: str = "",
        messages: Optional[Sequence[Mapping[str, Any]]] = None,
        form_data: Optional[Mapping[str, Any]] = None,
        session_id: Optional[str] = None,
    ) -> AsyncIterator[Dict[str, Any]]:
        """根据 PRD（可选已有 API 文档）流式生成提示词套件。"""
        if not prd_content or not prd_content.strip():
            yield {"type": "error", "data": {"error": "prd_content 不能为空"}}
            return

        document_content = prd_content.strip()
        if api_docs and api_docs.strip():
            document_content += f"\n\n## 已有 API 文档\n{api_docs.strip()}"

        prompt = build_prompt(
            "prompts",
            messages=messages,
            form_data=form_data,
            document_content=document_content,
        )
        async for event in self._run_document_stream(prompt, "prompts", session_id):
            yield event

    # ============ 文档优化 ============

    async def optimize_document_stream(
        self,
        original_document: str,
        requirements: str = "",
        *,
        document_type: str = "document",
        session_id: Optional[str] = None,
    ) -> AsyncIterator[Dict[str, Any]]:
        """按优化要求（未提供则按通用优化标准）流式优化文档。"""
        if not original_document or not original_document.strip():
            yield {"type": "error", "data": {"error": "original_document 不能为空"}}
            return

        effective_requirements = requirements.strip() or (
            "未提供具体优化要求，请按通用标准优化：内容完整性、逻辑清晰度、"
            "表达准确性、格式规范性、可执行性。"
        )
        prompt = build_prompt(
            "optimize",
            fields={
                "original_document": "（原文见下方「文档内容」）",
                "requirements": effective_requirements,
            },
            document_content=original_document,
        )
        async for event in self._run_document_stream(
            prompt, document_type, session_id
        ):
            yield event

    # ============ 文档查询（沿用原有占位实现） ============

    async def get_documents(self, session_id: str) -> List[Dict[str, Any]]:
        """
        获取会话的所有文档

        Args:
            session_id: 会话ID

        Returns:
            文档列表
        """
        # TODO: 实现实际的数据库查询
        return []

    async def get_document(self, document_id: str) -> Optional[Dict[str, Any]]:
        """
        获取文档详情

        Args:
            document_id: 文档ID

        Returns:
            文档信息字典，不存在返回 None
        """
        # TODO: 实现实际的数据库查询
        return None

    async def create_document(
        self,
        session_id: str,
        document_type: str,
        content: str,
        metadata: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        创建文档

        Args:
            session_id: 会话ID
            document_type: 文档类型 (prd, summary, etc.)
            content: 文档内容
            metadata: 附加元数据

        Returns:
            文档信息字典
        """
        # TODO: 实现实际的文档创建逻辑
        return {}

    async def delete_document(self, document_id: str) -> bool:
        """
        删除文档

        Args:
            document_id: 文档ID

        Returns:
            是否删除成功
        """
        # TODO: 实现实际的数据库删除
        return True


# 全局服务实例
document_service = DocumentService()
