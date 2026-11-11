import json
import sys
from unittest.mock import patch

sys.stdout.reconfigure(encoding="utf-8")

from fastapi.testclient import TestClient

from main import app
from services import document_service as ds

client = TestClient(app)


class FakeChunk:
    def __init__(self, content):
        self.content = content


class FakeStream:
    def __init__(self, chunks, fail_at=None):
        self.chunks = chunks
        self.fail_at = fail_at
        self.index = 0
        self.closed = False

    def __aiter__(self):
        return self

    async def __anext__(self):
        if self.fail_at is not None and self.index == self.fail_at:
            raise RuntimeError("mock stream failure")
        if self.index >= len(self.chunks):
            raise StopAsyncIteration
        chunk = FakeChunk(self.chunks[self.index])
        self.index += 1
        return chunk

    async def aclose(self):
        self.closed = True


class FakeLLM:
    def __init__(self, chunks, fail_at=None):
        self.chunks = chunks
        self.fail_at = fail_at
        self.stream = None

    def astream(self, messages):
        self.stream = FakeStream(self.chunks, self.fail_at)
        return self.stream


def parse_sse(text):
    assert text.endswith("\n\n"), "SSE 响应末尾缺少空行"
    events = []
    for block in text.split("\n\n"):
        if not block.strip():
            continue
        lines = block.splitlines()
        event = next(line[len("event: "):] for line in lines if line.startswith("event: "))
        data = next(line[len("data: "):] for line in lines if line.startswith("data: "))
        events.append({"event": event, "data": json.loads(data)})
    return events


def run_route(path, body):
    fake = FakeLLM(["# 结果", "\n第二段", " 结束"])
    with patch.object(ds, "get_llm", return_value=fake):
        resp = client.post(path, json=body)
    return resp, parse_sse(resp.text), fake


# 1. generate-prd-stream
resp, events, _ = run_route(
    "/api/conversation/generate-prd-stream",
    {
        "session_id": "s-prd",
        "messages": [{"role": "user", "content": "做一个报销工具"}],
        "form_data": {"name": "张三", "core_problem": "流程繁琐"},
        "extra_context": "预算有限",
    },
)
print("== PRD ==", resp.status_code, resp.headers["content-type"])
print([e["event"] for e in events])
assert resp.status_code == 200
assert "text/event-stream" in resp.headers["content-type"]
assert [e["event"] for e in events] == ["chunk", "chunk", "chunk", "done"]
assert all(e["data"] == {"content": c} for e, c in zip(events[:3], ["# 结果", "\n第二段", " 结束"]))
done = events[-1]["data"]
assert done["document_type"] == "prd"
assert done["content"] == "# 结果\n第二段 结束"
assert done["session_id"] == "s-prd"
assert set(done) == {"document_type", "content", "session_id"}

# 2. generate-api-docs-stream
resp, events, _ = run_route(
    "/api/conversation/generate-api-docs-stream",
    {"prd_content": "# PRD\n功能A", "session_id": "s-api"},
)
print("== API DOCS ==", resp.status_code)
assert resp.status_code == 200
assert [e["event"] for e in events] == ["chunk", "chunk", "chunk", "done"]
assert events[-1]["data"]["document_type"] == "api_docs"

# 3. generate-prompts-stream
resp, events, _ = run_route(
    "/api/conversation/generate-prompts-stream",
    {"prd_content": "# PRD", "api_docs": "## API", "session_id": "s-prompt"},
)
print("== PROMPTS ==", resp.status_code)
assert resp.status_code == 200
assert [e["event"] for e in events] == ["chunk", "chunk", "chunk", "done"]
assert events[-1]["data"]["document_type"] == "prompts"

# 4. optimize-document-stream（只传原文）
resp, events, _ = run_route(
    "/api/conversation/optimize-document-stream",
    {"original_document": "旧文档内容"},
)
print("== OPTIMIZE ==", resp.status_code, events[-1]["data"]["document_type"])
assert resp.status_code == 200
assert [e["event"] for e in events] == ["chunk", "chunk", "chunk", "done"]
assert events[-1]["data"]["document_type"] == "document"
assert events[-1]["data"]["session_id"] is None

# 5. 运行期异常 -> error 事件 + HTTP 200
fake_err = FakeLLM(["部分"], fail_at=1)
with patch.object(ds, "get_llm", return_value=fake_err):
    err_resp = client.post(
        "/api/conversation/generate-prd-stream",
        json={"session_id": "s-err", "messages": [{"role": "user", "content": "hi"}]},
    )
err_events = parse_sse(err_resp.text)
print("== ERROR ==", err_resp.status_code, err_events)
assert err_resp.status_code == 200
assert [e["event"] for e in err_events] == ["chunk", "error"]
assert err_events[-1]["data"] == {"error": "mock stream failure"}
assert fake_err.stream.closed is True

# 6. 缺参 -> 422
for path in (
    "/api/conversation/generate-api-docs-stream",
    "/api/conversation/generate-prompts-stream",
    "/api/conversation/optimize-document-stream",
):
    r = client.post(path, json={})
    print("== 缺参 ==", path, r.status_code)
    assert r.status_code == 422

print("\nALL ROUTE CHECKS PASSED")
