import os
from pathlib import Path

from dotenv import load_dotenv


# 当前代码所在的项目目录
BASE_DIR = Path(__file__).resolve().parent

# 加载项目目录中的 .env，不覆盖终端中已经设置的环境变量
load_dotenv(
    BASE_DIR / ".env",
    encoding="utf-8",
    override=False,
)

# 密钥从环境变量读取，不写在代码里
DASHSCOPE_API_KEY = os.getenv("DASHSCOPE_API_KEY", "").strip()

# 文档和向量数据库的位置
DOCS_DIR = BASE_DIR / "docs"
CHROMA_DIR = BASE_DIR / "chroma_db"

# 索引构建和检索必须共用这些配置
COLLECTION = "rag_demo"
EMBEDDING_MODEL = "qwen3.7-text-embedding"
EMBEDDING_DIM = 1024

# 回答问题的大模型配置
CHAT_MODEL = "qwen3.7-plus"
CHAT_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"


def require_api_key() -> str:
    """调用外部接口前，检查 API Key 是否已经配置。"""
    if not DASHSCOPE_API_KEY:
        raise RuntimeError(
            "缺少 DASHSCOPE_API_KEY。"
            "请设置环境变量，或在项目目录的 .env 文件中配置。"
        )

    return DASHSCOPE_API_KEY