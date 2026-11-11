"""
Conversation API routes - 对话相关接口
路由层只做参数解析，不写业务逻辑
"""
import asyncio
import json
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse

from api.schemas import (
    QuestionsResponse,
    SessionCreateRequest,
    SessionResponse,
    SessionListResponse,
    MessageCreateRequest,
    MessageResponseItem,
    ConversationCreateRequest,
    StartStreamRequest,
    ContinueStreamRequest,
    GeneratePRDStreamRequest,
    GenerateApiDocsStreamRequest,
    GeneratePromptsStreamRequest,
    OptimizeDocumentStreamRequest,
    ConversationStateResponse,
    ErrorResponse,
)

# 导入服务层（业务逻辑）
from services.conversation_service import ConversationService
from services.document_service import DocumentService

router = APIRouter(prefix="/api/conversation", tags=["conversation"])

# 服务实例
_conversation_service = ConversationService()
_document_service = DocumentService()

# SSE 响应统一响应头
SSE_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
    "Content-Type": "text/event-stream; charset=utf-8",
}


async def _make_sse_generator(
    event_generator: AsyncIterator[Dict[str, Any]],
) -> AsyncIterator[str]:
    """
    辅助函数：把服务层事件字典包装成规范 SSE 文本

    对外协议固定为 chunk / done / error 三态：
    - 服务层的 message 事件映射为 chunk，data 只保留 content
    - done / error 事件透传 data

    生成器内部异常会转成 error 事件后正常结束，避免 SSE 连接变成 500。

    Args:
        event_generator: 服务层的异步事件生成器

    Yields:
        符合 text/event-stream 规范的文本块（每条 data 后有空行）
    """
    try:
        async for event_data in event_generator:
            event_type = event_data.get("type", "chunk")
            if event_type == "message":
                event_type = "chunk"

            payload = event_data.get("data", {}) or {}
            if event_type == "chunk":
                payload = {"content": payload.get("content", "")}

            yield (
                f"event: {event_type}\n"
                f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
            )
    except asyncio.CancelledError:
        # 客户端断开时向上传播，由框架完成清理
        raise
    except Exception as exc:
        yield (
            "event: error\n"
            f"data: {json.dumps({'error': str(exc)}, ensure_ascii=False)}\n\n"
        )


# ============ 问题配置接口 ============

@router.get(
    "/questions",
    response_model=QuestionsResponse,
    summary="获取问题配置",
    description="读取 core/questions_config.json 并返回所有问题配置"
)
async def get_questions():
    """
    获取问题配置接口

    - 读取 questions_config.json 配置文件
    - 返回基础问题、高级问题、法律问题三类配置
    """
    config_path = Path(__file__).parent.parent / "core" / "questions_config.json"

    if not config_path.exists():
        raise HTTPException(status_code=404, detail="Questions config file not found")

    with open(config_path, "r", encoding="utf-8") as f:
        config_data = json.load(f)

    return QuestionsResponse(**config_data)


# ============ Session 相关接口 ============

@router.post(
    "/sessions",
    response_model=SessionResponse,
    summary="创建新会话",
    description="创建一个新的对话会话"
)
async def create_session(request: SessionCreateRequest):
    """
    创建新会话

    - 接收 user_id 和 metadata
    - 调用服务层创建会话
    - 返回会话信息
    """
    # 参数解析由 FastAPI/Pydantic 自动完成
    # 业务逻辑调用服务层
    session = await _conversation_service.create_session(
        user_id=request.user_id,
        metadata=request.metadata
    )
    return session


@router.get(
    "/sessions",
    response_model=SessionListResponse,
    summary="获取会话列表",
    description="获取当前用户的所有会话"
)
async def list_sessions(
    user_id: Optional[str] = Query(None, description="用户ID"),
    limit: int = Query(50, ge=1, le=100, description="返回数量限制"),
    offset: int = Query(0, ge=0, description="偏移量")
):
    """
    获取会话列表

    - 支持按 user_id 筛选
    - 支持分页（limit, offset）
    """
    sessions = await _conversation_service.list_sessions(
        user_id=user_id,
        limit=limit,
        offset=offset
    )
    return sessions


@router.get(
    "/sessions/{session_id}",
    response_model=SessionResponse,
    summary="获取会话详情",
    description="获取指定会话的详细信息"
)
async def get_session(session_id: str):
    """
    获取会话详情

    - 根据 session_id 获取会话信息
    - 如果不存在则抛出 404 错误
    """
    session = await _conversation_service.get_session(session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    return session


@router.delete(
    "/sessions/{session_id}",
    summary="删除会话",
    description="删除指定的会话"
)
async def delete_session(session_id: str):
    """
    删除会话

    - 根据 session_id 删除会话
    - 返回操作结果
    """
    success = await _conversation_service.delete_session(session_id)
    if not success:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"message": "Session deleted successfully"}


# ============ Message 相关接口 ============

@router.post(
    "/messages",
    response_model=MessageResponseItem,
    summary="发送消息",
    description="在会话中发送用户消息"
)
async def send_message(request: MessageCreateRequest):
    """
    发送消息

    - 接收 session_id 和 content
    - 调用服务层处理消息
    - 返回处理后的消息
    """
    message = await _conversation_service.add_message(
        session_id=request.session_id,
        content=request.content,
        role="user",
        metadata=request.metadata
    )
    return message


@router.get(
    "/sessions/{session_id}/messages",
    response_model=List[MessageResponseItem],
    summary="获取会话消息",
    description="获取指定会话的所有消息历史"
)
async def get_messages(session_id: str):
    """
    获取会话消息

    - 根据 session_id 获取消息列表
    - 返回按时间排序的消息
    """
    messages = await _conversation_service.get_messages(session_id)
    return messages


# ============ 对话流接口 (SSE) ============

@router.post(
    "/chat",
    summary="流式对话",
    description="发送消息并通过 SSE 流式接收 AI 响应"
)
async def chat(request: ConversationCreateRequest):
    """
    流式对话接口

    - 接收 session_id 和消息内容
    - 使用 SSE 流式返回 AI 响应
    - 支持流式输出
    """
    # 参数解析
    session_id = request.session_id
    messages = request.messages

    # 获取事件生成器：带表单数据视为首轮，否则接续已有对话
    if request.form_data:
        event_generator = _conversation_service.start_conversation_stream(
            form_data=request.form_data,
            messages=messages,
            session_id=session_id,
        )
    else:
        event_generator = _conversation_service.continue_conversation_stream(
            session_id=session_id,
            messages=messages,
        )

    # 返回 SSE 流式响应
    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


@router.post(
    "/start-stream",
    summary="首轮流式对话",
    description="接收表单数据与首条用户消息，通过 SSE 流式返回 AI 响应"
)
async def start_stream(request: StartStreamRequest):
    """
    首轮流式对话接口

    - 接收 session_id、form_data 与首轮消息
    - 服务层用表单数据构造上下文
    - 对外事件语义为 chunk / done / error
    """
    event_generator = _conversation_service.start_conversation_stream(
        form_data=request.form_data,
        messages=request.messages,
        session_id=request.session_id,
    )

    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


@router.post(
    "/continue-stream",
    summary="接续流式对话",
    description="基于完整历史消息接续对话，通过 SSE 流式返回 AI 响应"
)
async def continue_stream(request: ContinueStreamRequest):
    """
    接续流式对话接口

    - 接收 session_id 与完整历史消息（含本轮用户消息）
    - 服务层不再注入表单上下文，依赖历史消息
    - 对外事件语义为 chunk / done / error
    """
    event_generator = _conversation_service.continue_conversation_stream(
        session_id=request.session_id,
        messages=request.messages,
    )

    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


# ============ 文档流接口 (SSE) ============

@router.post(
    "/generate-prd-stream",
    summary="生成 PRD（流式）",
    description="根据对话历史与表单信息，通过 SSE 流式生成 PRD"
)
async def generate_prd_stream(request: GeneratePRDStreamRequest):
    """
    生成 PRD 流式接口

    - 接收 session_id、对话历史、表单数据与补充上下文
    - done 事件返回 document_type / content / session_id
    """
    event_generator = _document_service.generate_prd_stream(
        messages=request.messages,
        form_data=request.form_data,
        extra_context=request.extra_context,
        session_id=request.session_id,
    )

    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


@router.post(
    "/generate-api-docs-stream",
    summary="生成接口文档（流式）",
    description="根据 PRD 内容，通过 SSE 流式生成接口文档"
)
async def generate_api_docs_stream(request: GenerateApiDocsStreamRequest):
    """
    生成接口文档流式接口

    - prd_content 为必填项，缺失时由 FastAPI 返回 422
    - done 事件返回 document_type / content / session_id
    """
    event_generator = _document_service.generate_api_docs_stream(
        prd_content=request.prd_content,
        messages=request.messages,
        form_data=request.form_data,
        session_id=request.session_id,
    )

    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


@router.post(
    "/generate-prompts-stream",
    summary="生成提示词套件（流式）",
    description="根据 PRD（可选已有接口文档），通过 SSE 流式生成提示词套件"
)
async def generate_prompts_stream(request: GeneratePromptsStreamRequest):
    """
    生成提示词套件流式接口

    - prd_content 为必填项，缺失时由 FastAPI 返回 422
    - api_docs 可选，作为补充文档内容
    - done 事件返回 document_type / content / session_id
    """
    event_generator = _document_service.generate_prompts_stream(
        prd_content=request.prd_content,
        api_docs=request.api_docs,
        messages=request.messages,
        form_data=request.form_data,
        session_id=request.session_id,
    )

    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


@router.post(
    "/optimize-document-stream",
    summary="优化文档（流式）",
    description="根据原文与可选优化要求，通过 SSE 流式返回优化后的文档"
)
async def optimize_document_stream(request: OptimizeDocumentStreamRequest):
    """
    文档优化流式接口

    - original_document 为必填项，缺失时由 FastAPI 返回 422
    - requirements 可选，为空时使用通用优化指令
    - done 事件返回 document_type / content / session_id
    """
    event_generator = _document_service.optimize_document_stream(
        original_document=request.original_document,
        requirements=request.requirements,
        document_type=request.document_type,
        session_id=request.session_id,
    )

    return StreamingResponse(
        _make_sse_generator(event_generator),
        headers=SSE_HEADERS,
    )


# ============ 状态查询接口 ============

@router.get(
    "/sessions/{session_id}/state",
    response_model=ConversationStateResponse,
    summary="获取对话状态",
    description="获取当前会话的对话状态和已收集数据"
)
async def get_conversation_state(session_id: str):
    """
    获取对话状态

    - 返回当前会话的对话阶段
    - 返回已收集的数据
    - 返回是否完成
    """
    state = await _conversation_service.get_conversation_state(session_id)
    if not state:
        raise HTTPException(status_code=404, detail="Session not found")
    return state


# ============ 文档接口 (占位) ============

@router.get(
    "/sessions/{session_id}/documents",
    summary="获取会话文档",
    description="获取指定会话生成的所有文档"
)
async def get_documents(session_id: str):
    """
    获取会话文档

    - 暂时返回空列表
    - 后续由 document_service 实现
    """
    documents = await _document_service.get_documents(session_id)
    return {"documents": documents}


@router.get(
    "/documents/{document_id}",
    summary="获取文档详情",
    description="获取指定文档的详细信息和下载链接"
)
async def get_document(document_id: str):
    """
    获取文档详情

    - 暂时返回空实现
    - 后续由 document_service 实现
    """
    document = await _document_service.get_document(document_id)
    if not document:
        raise HTTPException(status_code=404, detail="Document not found")
    return document