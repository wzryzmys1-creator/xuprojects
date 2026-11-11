"""
Conversation Service - 对话业务逻辑服务
"""
import asyncio
import json
import uuid
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Mapping, Optional, Sequence

from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
)

from services.llm_factory import get_llm
from services.prompts import SYSTEM_PROMPT

# questions_config.json 提供字段中文标签与选项中文文案，用于把表单数据转成可读文本
_QUESTIONS_CONFIG_PATH = (
    Path(__file__).resolve().parent.parent / "core" / "questions_config.json"
)

_EMPTY_VALUE_TEXT = "未填写"

# 历史消息 role -> LangChain 消息类型
_ROLE_TO_MESSAGE_TYPE = {
    "user": "human",
    "human": "human",
    "assistant": "assistant",
    "ai": "assistant",
    "model": "assistant",
}

# LangChain 消息 type -> 前端可消费的 role（与 api/schemas.py 保持一致）
_MESSAGE_TYPE_TO_ROLE = {
    "human": "user",
    "ai": "assistant",
    "system": "system",
}


@lru_cache(maxsize=1)
def _load_question_meta() -> Dict[str, Dict[str, Any]]:
    """
    读取 questions_config.json，构建字段元数据缓存。

    Returns:
        {question_id: {"label": 中文标签, "options": {value: 中文选项文案}}}
    """
    meta: Dict[str, Dict[str, Any]] = {}
    try:
        with open(_QUESTIONS_CONFIG_PATH, "r", encoding="utf-8") as f:
            config = json.load(f)
    except (OSError, json.JSONDecodeError):
        # 配置缺失时降级为直接展示字段 key，不阻断对话
        return meta

    for group_key in ("base_questions", "advanced_questions", "legal_questions"):
        for question in config.get(group_key, []) or []:
            question_id = question.get("id")
            if not question_id:
                continue
            options = {
                str(option["value"]): option.get("label") or str(option["value"])
                for option in question.get("options") or []
                if isinstance(option, Mapping) and "value" in option
            }
            meta[str(question_id)] = {
                "label": question.get("label") or str(question_id),
                "options": options,
            }
    return meta


def _content_to_text(content: Any) -> str:
    """把 LangChain 消息内容（字符串 / 内容块列表）统一转成纯文本。"""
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


def _render_value(value: Any, options: Mapping[str, str]) -> str:
    """把单个表单值渲染成可读文本（空值、列表、嵌套字典均不输出 Python 字面量）。"""
    if value is None:
        return _EMPTY_VALUE_TEXT
    if isinstance(value, bool):
        return "是" if value else "否"
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return _EMPTY_VALUE_TEXT
        return options.get(text, text)
    if isinstance(value, Mapping):
        if not value:
            return _EMPTY_VALUE_TEXT
        return "，".join(
            f"{key}：{_render_value(item, {})}" for key, item in value.items()
        )
    if isinstance(value, (list, tuple, set)):
        rendered = [_render_value(item, options) for item in value]
        rendered = [item for item in rendered if item and item != _EMPTY_VALUE_TEXT]
        return "、".join(rendered) if rendered else _EMPTY_VALUE_TEXT
    return str(value)


def format_form_data(form_data: Optional[Mapping[str, Any]]) -> str:
    """
    把前端提交的表单字典转成易读文本。

    - 保持 form_data 的字段顺序
    - 字段 key 与选项 value 均映射为 questions_config.json 中的中文标签
    - 空字符串 / None / 空列表 / 空字典统一渲染为「未填写」
    - 列表使用「、」连接，字典使用「字段：值」连接，不输出 Python 字典字面量

    Args:
        form_data: 前端提交的表单字典

    Returns:
        多行文本，每行形如「- 姓名：张三」
    """
    if not form_data:
        return _EMPTY_VALUE_TEXT

    question_meta = _load_question_meta()
    lines: List[str] = []
    for field_id, value in form_data.items():
        info = question_meta.get(str(field_id), {})
        label = info.get("label") or str(field_id)
        rendered = _render_value(value, info.get("options") or {})
        lines.append(f"- {label}：{rendered}")

    return "\n".join(lines) if lines else _EMPTY_VALUE_TEXT


def _build_lc_messages(
    messages: Optional[Sequence[Mapping[str, Any]]] = None,
    form_data: Optional[Mapping[str, Any]] = None,
    *,
    include_form_data: bool = True,
    system_prompt: str = SYSTEM_PROMPT,
) -> List[BaseMessage]:
    """
    把历史消息 + 表单数据转换为 LangChain 消息对象。

    规则：
    - system prompt 只放一次且始终位于最前，历史中的 system 消息会被跳过
    - 表单数据以用户上下文的形式并入首条 HumanMessage，避免出现连续两条 HumanMessage
    - 仅在首轮（include_form_data=True）注入表单数据，后续轮次依赖已累积的历史

    Args:
        messages: 历史消息列表，每项含 role（user/assistant/system）与 content
        form_data: 前端提交的表单字典
        include_form_data: 是否注入表单数据上下文
        system_prompt: 系统提示词

    Returns:
        LangChain 消息列表
    """
    history: List[BaseMessage] = []
    for item in messages or []:
        role = str(item.get("role", "user")).strip().lower()
        if role == "system":
            continue
        content = _content_to_text(item.get("content"))
        if not content.strip():
            continue
        if _ROLE_TO_MESSAGE_TYPE.get(role) == "assistant":
            history.append(AIMessage(content=content))
        else:
            history.append(HumanMessage(content=content))

    lc_messages: List[BaseMessage] = [SystemMessage(content=system_prompt)]

    if include_form_data and form_data:
        context = "以下是用户在产品需求表单中提交的信息：\n" + format_form_data(form_data)
        first_human_index = next(
            (
                index
                for index, message in enumerate(history)
                if isinstance(message, HumanMessage)
            ),
            None,
        )
        if first_human_index is not None:
            # 表单上下文并入首条用户消息，保持 user/assistant 交替
            history[first_human_index] = HumanMessage(
                content=f"{context}\n\n{history[first_human_index].content}"
            )
        elif history:
            history.insert(0, HumanMessage(content=context))
        else:
            history.append(
                HumanMessage(
                    content=(
                        f"{context}\n\n"
                        "请基于以上信息开始对话，先确认需求并引导我补充关键细节。"
                    )
                )
            )

    lc_messages.extend(history)
    return lc_messages


def _serialize_messages(
    messages: Sequence[BaseMessage],
) -> List[Dict[str, str]]:
    """
    把 LangChain 消息转回前端可消费的消息格式。

    Args:
        messages: LangChain 消息列表

    Returns:
        消息列表，每项含 role（user/assistant/system）与 content
    """
    serialized: List[Dict[str, str]] = []
    for message in messages:
        role = _MESSAGE_TYPE_TO_ROLE.get(getattr(message, "type", ""), "user")
        serialized.append(
            {"role": role, "content": _content_to_text(message.content)}
        )
    return serialized


class ConversationService:
    """对话服务类，处理会话相关的业务逻辑"""

    def __init__(self, system_prompt: str = SYSTEM_PROMPT):
        self.system_prompt = system_prompt

    # ============ 流式对话 ============

    async def _stream_llm_text(
        self,
        lc_messages: Sequence[BaseMessage],
    ) -> AsyncIterator[str]:
        """
        调用 LangChain 模型的 astream，逐块产出文本。

        生成器被取消或提前关闭时，会关闭底层模型流。
        """
        stream = get_llm().astream(list(lc_messages))
        try:
            async for chunk in stream:
                text = _content_to_text(getattr(chunk, "content", chunk))
                if text:
                    yield text
        finally:
            close = getattr(stream, "aclose", None)
            if close is not None:
                await close()

    async def _run_stream(
        self,
        lc_messages: Sequence[BaseMessage],
        session_id: Optional[str],
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        统一的流式事件生成器。

        Yields:
            {"type": "message", "data": {"role": "assistant", "content": 增量文本}}
            {"type": "done", "data": {"session_id": ..., "messages": [...]}}
            {"type": "error", "data": {"error": 错误信息}}
        """
        collected: List[str] = []
        try:
            async for text in self._stream_llm_text(lc_messages):
                collected.append(text)
                yield {
                    "type": "message",
                    "data": {"role": "assistant", "content": text},
                }
        except asyncio.CancelledError:
            # 客户端断开 / 任务取消时需要向上传播，不能吞掉
            raise
        except Exception as exc:  # 模型或网络异常转为错误事件，避免流被硬中断
            yield {"type": "error", "data": {"error": str(exc)}}
            return

        answer = AIMessage(content="".join(collected))
        # 不向前端回传 system prompt，只返回用户/助手消息
        history = [
            message for message in lc_messages if not isinstance(message, SystemMessage)
        ]
        yield {
            "type": "done",
            "data": {
                "session_id": session_id,
                "messages": _serialize_messages([*history, answer]),
            },
        }

    async def start_conversation_stream(
        self,
        form_data: Mapping[str, Any],
        messages: Optional[Sequence[Mapping[str, Any]]] = None,
        session_id: Optional[str] = None,
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        首次对话：用表单数据构造上下文并流式生成。

        Args:
            form_data: 前端提交的表单字典
            messages: 首轮附带的历史消息（可为空）
            session_id: 会话 ID，仅用于 done 事件回传

        Yields:
            SSE 事件字典，格式与 api/conversation.py 的 _make_sse_generator 对齐
        """
        lc_messages = _build_lc_messages(
            messages,
            form_data,
            include_form_data=True,
            system_prompt=self.system_prompt,
        )
        async for event in self._run_stream(lc_messages, session_id):
            yield event

    async def continue_conversation_stream(
        self,
        session_id: str,
        messages: Sequence[Mapping[str, Any]],
    ) -> AsyncIterator[Dict[str, Any]]:
        """
        接续已有对话继续流式生成。

        Args:
            session_id: 会话 ID
            messages: 完整消息历史（须包含本轮用户消息），由调用方累积传入

        Yields:
            SSE 事件字典，格式与 api/conversation.py 的 _make_sse_generator 对齐
        """
        if not messages:
            yield {
                "type": "error",
                "data": {"error": "messages 不能为空，接续对话需要完整的消息历史"},
            }
            return

        lc_messages = _build_lc_messages(
            messages,
            include_form_data=False,
            system_prompt=self.system_prompt,
        )
        async for event in self._run_stream(lc_messages, session_id):
            yield event

    # ============ 会话 / 消息管理 ============

    async def create_session(
        self,
        user_id: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        创建新会话

        Args:
            user_id: 用户ID
            metadata: 附加元数据

        Returns:
            会话信息字典
        """
        session_id = str(uuid.uuid4())
        now = datetime.utcnow().isoformat()

        return {
            "session_id": session_id,
            "user_id": user_id,
            "status": "active",
            "created_at": now,
            "updated_at": now
        }

    async def list_sessions(
        self,
        user_id: Optional[str] = None,
        limit: int = 50,
        offset: int = 0
    ) -> Dict[str, Any]:
        """
        获取会话列表

        Args:
            user_id: 用户ID（筛选）
            limit: 返回数量限制
            offset: 偏移量

        Returns:
            包含 sessions 和 total 的字典
        """
        # TODO: 实现实际的数据库查询
        return {
            "sessions": [],
            "total": 0
        }

    async def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        """
        获取会话详情

        Args:
            session_id: 会话ID

        Returns:
            会话信息字典，不存在返回 None
        """
        # TODO: 实现实际的数据库查询
        return None

    async def delete_session(self, session_id: str) -> bool:
        """
        删除会话

        Args:
            session_id: 会话ID

        Returns:
            是否删除成功
        """
        # TODO: 实现实际的数据库删除
        return True

    async def add_message(
        self,
        session_id: str,
        content: str,
        role: str = "user",
        metadata: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        添加消息到会话

        Args:
            session_id: 会话ID
            content: 消息内容
            role: 角色 (user/assistant)
            metadata: 附加元数据

        Returns:
            消息信息字典
        """
        message_id = str(uuid.uuid4())
        now = datetime.utcnow().isoformat()

        return {
            "message_id": message_id,
            "session_id": session_id,
            "role": role,
            "content": content,
            "created_at": now,
            "metadata": metadata
        }

    async def get_messages(self, session_id: str) -> List[Dict[str, Any]]:
        """
        获取会话的所有消息

        Args:
            session_id: 会话ID

        Returns:
            消息列表
        """
        # TODO: 实现实际的数据库查询
        return []

    async def get_conversation_state(
        self,
        session_id: str
    ) -> Optional[Dict[str, Any]]:
        """
        获取对话状态

        Args:
            session_id: 会话ID

        Returns:
            对话状态字典
        """
        # TODO: 实现实际的数据库查询
        return None


# 全局服务实例
conversation_service = ConversationService()
