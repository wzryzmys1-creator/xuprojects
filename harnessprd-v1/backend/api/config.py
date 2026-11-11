"""
Config API routes - 配置相关接口（占位）
"""
from fastapi import APIRouter
from core.config import settings

router = APIRouter(prefix="/api/config", tags=["config"])


@router.get("/settings")
async def get_settings():
    """获取当前配置（脱敏后）"""
    return {
        "default_llm_provider": settings.default_llm_provider,
        "default_llm_model": settings.default_llm_model,
        "cors_origins": settings.cors_origins
    }