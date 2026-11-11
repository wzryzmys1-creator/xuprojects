"""
LLM Factory - LLM 工厂函数
根据配置自动选择并返回 LangChain LLM 实例
"""
from langchain_anthropic import ChatAnthropic
from langchain_openai import ChatOpenAI
from core.config import settings


def get_llm():
    """
    根据配置获取 LLM 实例

    Returns:
        LangChain LLM 实例 (ChatAnthropic 或 ChatOpenAI)

    Raises:
        ValueError: 当 provider 不支持或未配置 API key 时
    """
    provider = settings.default_llm_provider.lower()

    if provider == "anthropic":
        if not settings.anthropic_api_key:
            raise ValueError("ANTHROPIC_API_KEY 未配置")

        return ChatAnthropic(
            model=settings.default_llm_model,
            api_key=settings.anthropic_api_key,
            temperature=0.7,
            max_tokens=4096
        )

    elif provider == "openai":
        if not settings.openai_api_key:
            raise ValueError("OPENAI_API_KEY 未配置")

        return ChatOpenAI(
            model=settings.default_llm_model,
            api_key=settings.openai_api_key,
            base_url=settings.openai_base_url or None,
            temperature=0.7
        )

    else:
        raise ValueError(f"不支持的 LLM provider: {provider}")