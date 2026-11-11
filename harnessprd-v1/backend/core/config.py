"""
Core configuration for HarnessPRD
使用 pydantic-settings 实现配置管理
"""
from pydantic_settings import BaseSettings
from typing import List


class Settings(BaseSettings):
    """应用配置类，从环境变量加载配置"""

    # LLM API Keys
    openai_api_key: str = ""

    # LLM 提供商配置
    default_llm_provider: str = "OpenAI"
    default_llm_model: str = "deepseek-chat"
    openai_base_url: str = "https://api.deepseek.com/v1"

    # CORS 配置
    cors_origins: str = "http://localhost:5173"

    # 服务器配置
    host: str = "0.0.0.0"
    port: int = 8000

    class Config:
        env_file = ".env"
        case_sensitive = False


# 创建全局配置实例
settings = Settings()