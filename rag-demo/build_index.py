from __future__ import annotations

from pathlib import Path

import chromadb
from langchain_text_splitters import RecursiveCharacterTextSplitter

from config import CHROMA_DIR, COLLECTION, DOCS_DIR
from embeddings import embed_texts


CHUNK_SIZE = 500
CHUNK_OVERLAP = 80
ADD_BATCH_SIZE = 100


def load_markdown_documents() -> list[dict[str, str]]:
    """递归读取 docs/ 下的 Markdown 文件。"""
    if not DOCS_DIR.exists():
        raise RuntimeError(
            f"文档目录不存在：{DOCS_DIR}\n"
            "请先创建 docs/，并在其中放入 Markdown 文档。"
        )

    paths = sorted(DOCS_DIR.rglob("*.md"))

    if not paths:
        raise RuntimeError(
            f"文档目录中没有 Markdown 文件：{DOCS_DIR}\n"
            "请先把 .md 文档放入 docs/ 后再运行。"
        )

    documents: list[dict[str, str]] = []

    for path in paths:
        content = path.read_text(encoding="utf-8")

        if not content.strip():
            print(f"跳过空文档：{path.name}")
            continue

        relative_source = path.relative_to(DOCS_DIR).as_posix()

        documents.append(
            {
                "page_content": content,
                "source": relative_source,
            }
        )

    if not documents:
        raise RuntimeError("docs/ 中没有可用的非空 Markdown 文档。")

    return documents


def split_documents(
    documents: list[dict[str, str]],
) -> list[dict[str, object]]:
    """使用 LangChain 切分器切块，并保留来源信息。"""
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=CHUNK_SIZE,
        chunk_overlap=CHUNK_OVERLAP,
        separators=[
            "\n# ",
            "\n## ",
            "\n### ",
            "\n\n",
            "\n",
            "。",
            "！",
            "？",
            "；",
            "，",
            " ",
            "",
        ],
        length_function=len,
    )

    chunks: list[dict[str, object]] = []

    for document in documents:
        pieces = splitter.split_text(document["page_content"])

        for piece in pieces:
            if piece.strip():
                chunks.append(
                    {
                        "page_content": piece,
                        "source": document["source"],
                    }
                )

    if not chunks:
        raise RuntimeError("文档切分后没有得到任何有效片段。")

    for chunk_idx, chunk in enumerate(chunks):
        chunk["chunk_idx"] = chunk_idx

    return chunks


def recreate_collection(client: chromadb.PersistentClient):
    """删除旧集合并创建新的集合。"""
    try:
        client.delete_collection(name=COLLECTION)
        print(f"已删除旧 Collection：{COLLECTION}")
    except chromadb.errors.NotFoundError:
        # Collection 不存在是首次运行时的正常情况。
        print(f"旧 Collection 不存在，直接创建：{COLLECTION}")

    return client.create_collection(
    name=COLLECTION,
    metadata={"hnsw:space": "cosine"},
)


def write_chunks(
    collection,
    chunks: list[dict[str, object]],
    embeddings: list[list[float]],
) -> None:
    """把文本、向量和元数据批量写入 Chroma。"""
    if len(chunks) != len(embeddings):
        raise RuntimeError(
            f"片段数量和向量数量不一致："
            f"片段 {len(chunks)} 条，向量 {len(embeddings)} 条。"
        )

    for start in range(0, len(chunks), ADD_BATCH_SIZE):
        batch_chunks = chunks[start : start + ADD_BATCH_SIZE]
        batch_embeddings = embeddings[start : start + ADD_BATCH_SIZE]

        collection.add(
            ids=[
                f"chunk-{chunk['chunk_idx']:06d}"
                for chunk in batch_chunks
            ],
            documents=[
                str(chunk["page_content"])
                for chunk in batch_chunks
            ],
            embeddings=batch_embeddings,
            metadatas=[
                {
                    "source": str(chunk["source"]),
                    "chunk_idx": int(chunk["chunk_idx"]),
                }
                for chunk in batch_chunks
            ],
        )


def build_index() -> int:
    """执行完整的本地索引构建流程。"""
    documents = load_markdown_documents()
    print(f"加载了 {len(documents)} 个文件")

    chunks = split_documents(documents)
    print(f"切成了 {len(chunks)} 个片段")

    texts = [str(chunk["page_content"]) for chunk in chunks]
    embeddings = embed_texts(texts)
    print(f"生成了 {len(embeddings)} 条向量")

    CHROMA_DIR.mkdir(parents=True, exist_ok=True)
    client = chromadb.PersistentClient(path=str(CHROMA_DIR))
    collection = recreate_collection(client)

    write_chunks(collection, chunks, embeddings)

    stored_count = collection.count()

    if stored_count != len(chunks):
        raise RuntimeError(
            f"Chroma 写入数量检查失败："
            f"预期 {len(chunks)} 条，实际 {stored_count} 条。"
        )

    print(f"索引保存到了：{CHROMA_DIR}")
    print(f"Collection：{COLLECTION}")
    print(f"记录数量：{stored_count}")

    return stored_count


def main() -> int:
    try:
        build_index()
    except Exception as exc:
        print(f"索引构建失败：{type(exc).__name__}: {exc}")
        raise

    return 0


if __name__ == "__main__":
    raise SystemExit(main())