# LangGraph 的持久化机制是什么？如何保存执行状态？

## 持久化保存什么

LangGraph 可以通过 checkpointer 保存工作流执行中的状态检查点。
检查点记录线程在执行步骤边界上的状态和相关执行信息，
用于读取状态、恢复流程和支持人工介入等功能。

检查点不是每执行一行 Python 代码就保存一次。
如果节点内部包含多个操作，不能认为每个操作之间都有独立检查点。

持久化保存的是工作流状态与执行信息。
它不会自动保存没有写入状态的全部 Python 局部变量，
也不会替代业务数据库保存所有订单或客户资料。

## checkpointer 和 thread_id

编译图时传入 checkpointer，启用对应的检查点能力。
调用图时通过 configurable 中的 thread_id 标识执行线程。

同一业务会话通常应使用稳定的 thread_id。
不同用户或不同业务会话需要合理区分，
避免把不相关的状态放进同一个线程。

thread_id 是线程标识，不是用户身份验证机制。
生产环境仍然需要权限控制，不能只靠猜不到线程编号保护数据。

## 使用内存检查点演示

InMemorySaver 将检查点保存在当前进程内存中，
适合学习、测试和演示。
进程结束后，内存检查点不会作为磁盘数据保留下来。

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.memory import InMemorySaver


class State(TypedDict):
    question: str
    answer: str


def answer_node(state: State):
    return {"answer": "当前问题：" + state["question"]}


builder = StateGraph(State)
builder.add_node("answer", answer_node)
builder.add_edge(START, "answer")
builder.add_edge("answer", END)

app = builder.compile(checkpointer=InMemorySaver())

config = {
    "configurable": {
        "thread_id": "demo-thread-001",
    }
}

app.invoke({"question": "状态保存在哪里？"}, config=config)
snapshot = app.get_state(config)
print(snapshot.values)
```

get_state 用于读取该线程的状态快照。
它不是重新执行所有节点的命令。
需要查看历史时，可以使用对应的状态历史接口。

## 如何跨进程保存

如果需要程序关闭后再次读取状态，需要选择持久化后端，
例如 SQLite 或 PostgreSQL 对应的 checkpointer 实现。

这些实现可能需要安装独立的检查点集成包，
并按后端要求配置连接、初始化和连接生命周期。
不能把内存版本示例改一个文件名，就认为已经保存到磁盘。

## 具体场景与边界

在需要人工审核的流程中，系统先保存审核前的状态，
等待审核结果，再使用同一 thread_id 恢复对应线程。
如果进程可能重启，应使用适合该场景的持久化后端。

checkpointer 不等于跨线程共享的长期记忆。
不同会话之间共享用户偏好等资料，通常需要另外设计存储方案。

Chroma 保存文档片段与向量，支持相似度检索。
checkpointer 保存工作流执行状态，两者解决的问题不同。
本 RAG Demo 使用 Chroma，不需要引入 LangGraph 检查点。
