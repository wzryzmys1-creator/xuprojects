"""
API schemas - Pydantic 请求/响应模型定义
"""
from typing import Optional, List, Any
from pydantic import BaseModel, Field


# ============ 通用响应模型 ============

class MessageResponse(BaseModel):
    """通用消息响应"""
    message: str


class ErrorResponse(BaseModel):
    """错误响应"""
    error: str
    detail: Optional[str] = None


# ============ Conversation 相关的 Schema ============

class QuestionOption(BaseModel):
    """问题选项"""
    value: str
    label: str


class QuestionConfig(BaseModel):
    """问题配置"""
    id: str
    label: str
    question: str
    description: Optional[str] = None
    type: str  # text, select, radio, checkbox
    options: Optional[List[QuestionOption]] = None
    required: bool = False


class QuestionsResponse(BaseModel):
    """问题配置响应"""
    base_questions: List[QuestionConfig]
    advanced_questions: List[QuestionConfig]
    legal_questions: List[QuestionConfig]


class SessionCreateRequest(BaseModel):
    """创建会话请求"""
    user_id: Optional[str] = None
    metadata: Optional[dict] = None


class SessionResponse(BaseModel):
    """会话响应"""
    session_id: str
    user_id: Optional[str] = None
    status: str
    created_at: str
    updated_at: Optional[str] = None


class SessionListResponse(BaseModel):
    """会话列表响应"""
    sessions: List[SessionResponse]
    total: int


class MessageCreateRequest(BaseModel):
    """发送消息请求"""
    session_id: str
    content: str
    metadata: Optional[dict] = None


class MessageResponseItem(BaseModel):
    """消息响应"""
    message_id: str
    session_id: str
    role: str  # user, assistant
    content: str
    created_at: str
    metadata: Optional[dict] = None


class ConversationCreateRequest(BaseModel):
    """创建对话请求"""
    session_id: str
    messages: List[dict] = Field(default_factory=list)
    form_data: Optional[dict] = None


class StartStreamRequest(BaseModel):
    """首轮流式对话请求"""
    session_id: str
    form_data: dict
    messages: List[dict] = Field(default_factory=list)


class ContinueStreamRequest(BaseModel):
    """接续流式对话请求"""
    session_id: str
    messages: List[dict] = Field(default_factory=list)


class GeneratePRDStreamRequest(BaseModel):
    """生成 PRD 流式请求"""
    session_id: Optional[str] = None
    messages: List[dict] = Field(default_factory=list)
    form_data: Optional[dict] = None
    extra_context: str = ""


class GenerateApiDocsStreamRequest(BaseModel):
    """生成接口文档流式请求"""
    prd_content: str
    session_id: Optional[str] = None
    messages: List[dict] = Field(default_factory=list)
    form_data: Optional[dict] = None


class GeneratePromptsStreamRequest(BaseModel):
    """生成提示词套件流式请求"""
    prd_content: str
    api_docs: str = ""
    session_id: Optional[str] = None
    messages: List[dict] = Field(default_factory=list)
    form_data: Optional[dict] = None


class OptimizeDocumentStreamRequest(BaseModel):
    """文档优化流式请求"""
    original_document: str
    requirements: str = ""
    document_type: str = "document"
    session_id: Optional[str] = None


class ConversationStateResponse(BaseModel):
    """对话状态响应"""
    session_id: str
    current_step: str
    collected_data: dict
    is_complete: bool


class SSEvent(BaseModel):
    """SSE 事件"""
    event: Optional[str] = None
    data: Any