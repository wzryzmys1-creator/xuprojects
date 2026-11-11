"""
HarnessPRD Backend - FastAPI 入口文件
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from core.config import settings
from api import conversation, config as config_router

app = FastAPI(
    title="HarnessPRD API",
    description="AI-powered PRD generation tool",
    version="1.0.0"
)

# CORS 中间件配置
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins.split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 注册路由（conversation 和 config 路由已内置 prefix）
app.include_router(conversation.router)
app.include_router(config_router.router)


@app.get("/")
async def root():
    """健康检查接口"""
    return {"status": "ok", "message": "HarnessPRD API is running"}


@app.get("/health")
async def health_check():
    """详细健康检查"""
    return {
        "status": "healthy",
        "service": "HarnessPRD",
        "version": "1.0.0"
    }


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=settings.host,
        port=settings.port,
        reload=True
    )