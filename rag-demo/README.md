# RAG 本地文档问答

读取 docs/ 中的 Markdown 文档，切分后生成向量并保存到本地
Chroma。提问时检索最相关的 4 个片段，再让千问依据片段回答。

## 环境准备

使用 Python 3.11：

```powershell
conda create -n rag-demo python=3.11
conda activate rag-demo
python -m pip install -r requirements.txt
```

## 项目结构

```text
rag-demo/
├── docs/
├── .env.example
├── .gitignore
├── README.md
├── requirements.txt
├── config.py
├── embeddings.py
├── build_index.py
├── ask.py
├── prepare_docs.py
└── fix_titles.py
```

运行后会生成 chroma_db/，保存本地索引。

## 配置

将 .env.example 复制为 .env，填写百炼 API Key：

```dotenv
DASHSCOPE_API_KEY=你的百炼密钥
```

Key 需要具有向量模型和回答模型的调用权限。
真实密钥不要提交到 Git。

模型配置在 config.py：

- 向量模型：qwen3.7-text-embedding
- 向量维度：1024
- 回答模型：qwen3.7-plus，须与 API Key 权限一致

## 文档与切分

把 UTF-8 编码的 Markdown 文件放进 docs/，支持子目录。

切分参数在 build_index.py：

- chunk_size=500：每块最多 500 字符。
- chunk_overlap=80：合并切分单元时的目标重叠长度，
  实际相邻块不一定恰好重叠 80 字符。

## 运行

```powershell
conda activate rag-demo
cd .\rag-demo
$env:PYTHONUTF8="1"
$env:NO_PROXY="dashscope.aliyuncs.com"
```

构建索引：

```powershell
python build_index.py
```

提问：

```powershell
python ask.py "条件边和普通边有什么区别？"
```

隐藏检索详情：

```powershell
python ask.py "条件边和普通边有什么区别？" --no-hits
```

## 常见问题

- 缺少 API Key：检查 .env 中的 DASHSCOPE_API_KEY。
- 401：检查密钥是否有效，是否来自百炼平台。
- 403：检查 Key 的模型权限、业务空间和服务开通状态。
- docs/ 没有文档：放入至少一篇非空的 .md 文件。
- 找不到 Collection：先运行 python build_index.py。
- 修改文档或切分参数：重新构建索引，更新文本块。
- 修改向量模型或维度：必须重建索引，不能混用不同向量。
- 当前脚本每次完整重建 Collection，不会追加重复记录。

## 回答边界

程序通过提示词要求模型只依据召回片段回答，
资料不足时回答“资料中没有提到”。

这是模型对本次召回片段的判断，不保证整个知识库都没有答案，
也不能完全避免模型误判。
