# LangGraph 的人机交互功能如何实现？

## 人工介入的用途

人机交互是指工作流在指定位置暂停，
把待审核内容交给用户或操作人员，
收到人工输入后再继续执行。

例如，自动生成退款方案后，系统可以等待工作人员确认，
再决定是否进入实际退款操作。
人工审核能够参与流程，但业务系统仍需要独立的权限检查。

## interrupt 与 Command

节点内部可以调用 interrupt，把需要人工处理的数据交给调用方。
流程暂停后，调用方展示这些数据并收集人工决定。

恢复时，调用方使用 Command(resume=...) 提交人工输入。
恢复值会作为对应 interrupt 调用的返回值，
节点可以根据这个值决定后续处理。

要支持这种暂停恢复流程，需要配置 checkpointer，
并在调用和恢复时使用相同的 thread_id。

## 具体场景：人工审批演示

下面示例直接用固定的同意结果模拟人工输入。
实际业务中，这个结果应来自用户操作或审核系统。

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.memory import InMemorySaver
from langgraph.types import interrupt, Command


class ApprovalState(TypedDict):
    proposal: str
    approved: bool


def review(state: ApprovalState):
    decision = interrupt(
        {
            "message": "请审核以下方案",
            "proposal": state["proposal"],
        }
    )
    return {"approved": bool(decision["approved"])}


builder = StateGraph(ApprovalState)
builder.add_node("review", review)
builder.add_edge(START, "review")
builder.add_edge("review", END)

app = builder.compile(checkpointer=InMemorySaver())
config = {"configurable": {"thread_id": "approval-demo-001"}}

paused = app.invoke(
    {"proposal": "为客户提供补发方案"},
    config=config,
)
print(paused)

finished = app.invoke(
    Command(resume={"approved": True}),
    config=config,
)
print(finished["approved"])
```

## 恢复时会发生什么

恢复执行时，包含 interrupt 的节点会从节点开头重新执行。
对应 interrupt 会接收恢复值，然后流程继续向后运行。

因此，interrupt 之前的操作可能再次执行。
如果在暂停前已经发送邮件、扣款或创建订单，
恢复时可能重复产生这些副作用。

处理这类操作时，应设计幂等性，
或者把副作用操作安排到合适的独立节点。
不能把暂停恢复理解为操作系统从某一行代码原地继续。

同一个节点内有多个 interrupt 时，还需要保持调用顺序稳定，
避免恢复值对应到错误的人工交互位置。

## 容易混淆的边界

interrupt 是流程暂停机制，不是完整的用户界面。
页面、通知和人工输入收集需要由调用方实现。

节点中的 interrupt 使用特殊控制流程实现暂停，
不要用宽泛的异常捕获把它当成普通业务失败处理。

示例中的 InMemorySaver 只适合当前进程演示。
如果审批等待期间服务可能重启，应使用持久化检查点后端。

不是每次调用模型都需要人工审核。
应在高影响操作或业务明确要求审核的环节设置人工介入点。
