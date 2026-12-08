# LangGraph 的条件边如何使用？

## 条件边解决什么问题

普通边表示固定的执行关系。例如，检索节点完成后，
始终进入回答节点，就可以使用普通边。

条件边用于根据当前状态选择下一步。
例如，检索完成后，资料充足时进入回答节点，
资料不足时进入提示节点，告诉用户补充资料。

条件边的核心是路由函数。
路由函数读取当前状态，返回一个路由标识。
图根据这个标识和路径映射，选择要执行的节点。

## 普通边和条件边的区别

普通边通过 add_edge 添加，后续节点已经确定。
条件边通过 add_conditional_edges 添加，后续节点由运行时状态决定。

条件边不一定需要大模型参与判断。
检查列表是否为空、分数是否达到标准、是否需要人工审批，
都可以用普通 Python 代码完成。

路由函数主要负责选择路径。
业务处理和状态更新通常放在节点中，
不要把路由函数误认为必须执行全部业务逻辑的节点。

## 具体场景：检索后决定是否回答

下面的示例根据 context 是否包含有效文本选择路径。
为了便于理解，检索节点直接返回固定资料，不调用外部接口。

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END


class QAState(TypedDict):
    question: str
    context: str
    answer: str


def retrieve(state: QAState):
    return {"context": "条件边根据状态选择后续节点。"}


def route_after_retrieval(state: QAState):
    if state["context"].strip():
        return "enough"
    return "missing"


def answer(state: QAState):
    return {"answer": state["context"]}


def no_context(state: QAState):
    return {"answer": "资料中没有提到，请补充文档。"}


builder = StateGraph(QAState)
builder.add_node("retrieve", retrieve)
builder.add_node("answer", answer)
builder.add_node("no_context", no_context)

builder.add_edge(START, "retrieve")
builder.add_conditional_edges(
    "retrieve",
    route_after_retrieval,
    {
        "enough": "answer",
        "missing": "no_context",
    },
)
builder.add_edge("answer", END)
builder.add_edge("no_context", END)

app = builder.compile()
result = app.invoke({"question": "条件边有什么作用？"})
print(result["answer"])
```

## 使用时需要注意什么

路由函数返回的标识必须能够对应到路径映射中的目标。
例如返回 enough，映射中就需要有 enough 对应的节点。

如果路由可以返回前面已经执行过的节点，就能形成循环。
循环需要设置明确的结束条件，避免一直重复执行。

不要为了表示“二选一”，同时从源节点添加一条普通边
和一条条件边。普通边不会因为条件边选择其他路径就自动失效，
这种写法可能让不希望执行的路径也参与运行。

条件边负责控制执行路径，不负责保证资料本身的质量。
即使进入回答节点，仍然需要约束模型依据参考资料回答。
