# LangGraph 中如何处理错误和异常？

## 先区分错误类型

工作流中的错误可以来自网络、外部接口、输入数据和程序本身。

临时网络超时可能在稍后重试成功。
密钥无效通常需要修正配置，反复重试不会自动解决。
输入缺少字段需要补充数据。
变量名拼错等程序错误需要修复代码。

错误处理应根据原因选择措施，
不能对所有异常都返回“成功”，也不能对所有错误无限重试。

## 节点重试策略

LangGraph 可以为节点配置 RetryPolicy，
对符合条件的失败执行有限次数重试。

下面演示为网络请求类节点设置重试策略。
示例节点本身不发送请求，重点是展示策略配置位置。

```python
from typing import TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.types import RetryPolicy


class State(TypedDict):
    result: str


def fetch_data(state: State):
    # 实际项目中可以在这里调用外部接口。
    return {"result": "数据读取成功"}


builder = StateGraph(State)
builder.add_node(
    "fetch_data",
    fetch_data,
    retry_policy=RetryPolicy(
        max_attempts=3,
        retry_on=(TimeoutError, ConnectionError),
    ),
)
builder.add_edge(START, "fetch_data")
builder.add_edge("fetch_data", END)

app = builder.compile()
print(app.invoke({}))
```

max_attempts 包含首次尝试，不是首次失败后再额外重试三次。
达到尝试上限仍然失败时，错误会继续向调用方传播。

这里使用的是 Python 内置异常类型。
实际 SDK 可能抛出自己的超时或连接异常，
需要按 SDK 的异常类型配置，不能只根据错误文字猜测。

## 可预期的业务失败

如果某种结果属于正常业务分支，可以在状态中明确表达。
例如检索没有找到资料，可以返回空的 context，
再通过条件边进入“资料不足”节点。

没有相关资料和接口请求失败是两种情况。
前者是检索结果，后者是系统错误，
不能把两者都静默转换成空资料，否则会掩盖故障。

对可预期异常，可以捕获具体类型并给出清晰说明。
对未知异常，应保留错误信息并向上抛出，
方便定位问题，不能简单 except Exception 后什么都不做。

## 重试与副作用

节点重试会再次执行该节点。
如果节点已经写入部分数据、发送通知或完成扣款，
重复执行可能造成重复操作。

因此，有副作用的节点需要幂等设计，
例如使用业务唯一编号检查操作是否已经完成。
重试策略不能自动保证业务只执行一次。

## 具体场景：外部模型接口超时

模型请求超时后，可以对确认属于临时故障的情况有限重试。
如果服务明确返回密钥无效，应提示检查密钥和访问权限。
如果是输入长度超限，应缩短输入或调整切块，而不是原样重试。

日志应保留定位所需的信息，例如节点名、异常类型和请求状态码。
日志不应输出 API Key，也应避免记录不必要的敏感原文。

检查点可以支持失败后的状态恢复，
但不意味着失败节点内部的所有操作都能够自动回滚。
恢复和重试都需要结合节点边界、检查点后端和业务幂等性设计。
