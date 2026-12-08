from __future__ import annotations

from typing import Any

from dashscope import TextEmbedding

from config import (
    EMBEDDING_DIM,
    EMBEDDING_MODEL,
    require_api_key,
)


BATCH_SIZE = 10


def _get_response_value(response: Any, name: str, default: Any = None) -> Any:
    """兼容 DashScope SDK 响应对象和字典两种访问方式。"""
    if isinstance(response, dict):
        return response.get(name, default)

    return getattr(response, name, default)


def _extract_embeddings(response: Any) -> list[dict[str, Any]]:
    """从 DashScope 响应中提取向量列表。"""
    output = _get_response_value(response, "output", {})

    if isinstance(output, dict):
        embeddings = output.get("embeddings")
    else:
        embeddings = getattr(output, "embeddings", None)

    if not embeddings:
        raise RuntimeError(
            "DashScope 返回成功响应，但没有找到 output.embeddings。"
        )

    result: list[dict[str, Any]] = []

    for item in embeddings:
        if isinstance(item, dict):
            text_index = item.get("text_index")
            embedding = item.get("embedding")
        else:
            text_index = getattr(item, "text_index", None)
            embedding = getattr(item, "embedding", None)

        if text_index is None or embedding is None:
            raise RuntimeError(
                "DashScope 返回的向量记录缺少 text_index 或 embedding。"
            )

        result.append(
            {
                "text_index": int(text_index),
                "embedding": list(embedding),
            }
        )

    return result


def _embed_batch(texts: list[str], api_key: str) -> list[list[float]]:
    """调用 DashScope 处理一批文本，并按原文本顺序返回向量。"""
    try:
        response = TextEmbedding.call(
            model=EMBEDDING_MODEL,
            input=texts,
            dimension=EMBEDDING_DIM,
            api_key=api_key,
        )
    except Exception as exc:
        raise RuntimeError(
            f"调用 DashScope Embedding 接口失败：{type(exc).__name__}: {exc}"
        ) from exc

    status_code = _get_response_value(response, "status_code")
    code = _get_response_value(response, "code")
    message = _get_response_value(response, "message")

    if status_code != 200:
        raise RuntimeError(
            "DashScope Embedding 接口返回失败："
            f"status_code={status_code}, code={code}, message={message}"
        )

    records = _extract_embeddings(response)

    if len(records) != len(texts):
        raise RuntimeError(
            "DashScope 返回的向量数量与输入文本数量不一致："
            f"输入 {len(texts)} 条，返回 {len(records)} 条。"
        )

    ordered: list[list[float] | None] = [None] * len(texts)

    for record in records:
        text_index = record["text_index"]
        vector = record["embedding"]

        if text_index < 0 or text_index >= len(texts):
            raise RuntimeError(
                f"DashScope 返回了无效的 text_index：{text_index}"
            )

        if len(vector) != EMBEDDING_DIM:
            raise RuntimeError(
                f"Embedding 维度错误：期望 {EMBEDDING_DIM}，"
                f"实际 {len(vector)}。"
            )

        if ordered[text_index] is not None:
            raise RuntimeError(
                f"DashScope 返回了重复的 text_index：{text_index}"
            )

        ordered[text_index] = [float(value) for value in vector]

    if any(vector is None for vector in ordered):
        raise RuntimeError(
            "DashScope 返回的 text_index 不完整，无法恢复原始顺序。"
        )

    return [vector for vector in ordered if vector is not None]


def embed_texts(texts: list[str]) -> list[list[float]]:
    """
    将文本列表转换为向量列表。

    要求：
    - 空列表直接返回空列表；
    - 每批最多处理 10 条文本；
    - 按 text_index 恢复原始顺序；
    - 每个向量必须与共享配置中的 EMBEDDING_DIM 一致（当前为 1024 维）；
    - API Key 只从环境变量或 .env 读取。
    """
    if not texts:
        return []

    if any(not isinstance(text, str) for text in texts):
        raise TypeError("embed_texts() 的输入必须是字符串列表。")

    api_key = require_api_key()
    vectors: list[list[float]] = []

    for start in range(0, len(texts), BATCH_SIZE):
        batch = texts[start : start + BATCH_SIZE]
        vectors.extend(_embed_batch(batch, api_key))

    return vectors
