# LangGraph 的编译和执行过程是怎样的？

## 定义图和执行图是两个阶段

构建工作流时，先声明状态结构，再添加节点和边。
这个阶段描述流程长什么样，并没有真正执行节点。

调用 builder.compile() 后，得到可执行的图对象。
编译会进行结构检查，例如检查边引用的节点是否存在，
并将图定义转换为可以运行的对象。

编译不代表节点已经运行，也不代表外部接口一定可用。
模型密钥错误、网络超时和业务数据错误，
仍然可能在真正执行节点时发生。

## 使用 invoke 执行

invoke 接收初始输入，运行工作流，并返回最终输出。
对于默认输出结构的 StateGraph，通常可以从结果中读取状态字段。

初始输入需要满足工作流实际使用的字段要求。
如果节点读取一个不存在的字段，可能在运行时产生错误。
不能因为声明了 TypedDict，就认为所有输入都已完成运行时校验。

下面是一个不需要调用模型的完整示例。

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END


class State(TypedDict):
    question: str
    answer: str


def answer_node(state: State):
    return {"answer": "收到的问题是：" + state["question"]}


builder = StateGraph(State)
builder.add_node("answer", answer_node)
builder.add_edge(START, "answer")
builder.add_edge("answer", END)

app = builder.compile()

result = app.invoke({"question": "如何执行图？"})
print(result["answer"])
```

## 使用 stream 观察过程

invoke 适合关心最终结果的场景。
stream 适合需要观察中间步骤的场景，例如在终端展示处理进度。

stream_mode="updates" 时，可以观察节点返回的状态更新。
stream_mode="values" 时，可以观察各执行步骤后的完整状态。
两种模式输出的数据结构不同，处理时应明确选择的模式。

```python
for update in app.stream(
    {"question": "如何观察执行过程？"},
    stream_mode="updates",
):
    print(update)
```

图的状态流式输出不等于模型逐字输出。
如果需要展示模型生成的 token，需要使用适合模型消息的流式模式，
不能把每一次状态更新都理解成一个模型 token。

## 异步执行

异步应用可以使用 ainvoke 和 astream。
当节点包含异步接口调用时，应使用与节点实现匹配的执行方式。
在普通同步脚本里，不需要为了简单流程额外引入异步结构。

## 具体场景与边界

开发人员调试多节点问答流程时，可以先使用 stream 查看
检索节点和回答节点各自返回了什么，定位资料是否正确传递。
确认流程后，命令行程序可以使用 invoke 获取最终答案。

图能够编译成功，只能说明通过了相应结构检查，
不能代替真实执行测试，也不能证明生成答案准确。

普通的 compile() 不会自动把执行状态持久化到磁盘。
如果需要暂停恢复或跨进程保存状态，需要额外配置 checkpointer。
