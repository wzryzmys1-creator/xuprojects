from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent
DOCS_DIR = BASE_DIR / "docs"

DOCUMENTS = {
    "LangGraph的条件边如何使用？.md": r"""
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
""",

    "LangGraph的编译和执行过程是怎样的？.md": r"""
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
""",

    "LangGraph的持久化机制是什么？如何保存执行状态？.md": r"""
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
""",

    "LangGraph的人机交互功能如何实现？.md": r"""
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
""",

    "LangGraph中如何处理错误和异常？.md": r"""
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
""",
}


def create_documents() -> None:
    """只创建缺少的示例文档，不覆盖现有文件。"""
    DOCS_DIR.mkdir(parents=True, exist_ok=True)

    for filename, content in DOCUMENTS.items():
        path = DOCS_DIR / filename

        try:
            with path.open("x", encoding="utf-8", newline="\n") as file:
                file.write(content.strip() + "\n")
        except FileExistsError:
            print(f"保留已有文件：{filename}")
        else:
            print(f"已创建：{filename}")


def check_documents() -> bool:
    """检查全部 Markdown 文件的编码、内容和一级标题。"""
    paths = sorted(DOCS_DIR.rglob("*.md"))
    print(f"\n共找到 {len(paths)} 篇 Markdown 文档：")

    passed = len(paths) >= 7

    for path in paths:
        source = path.relative_to(DOCS_DIR).as_posix()

        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError as exc:
            print(f"[失败] {source}：不是有效的 UTF-8，{exc}")
            passed = False
            continue

        lines = content.splitlines()
        first_line = lines[0] if lines else ""

        if not content.strip():
            print(f"[失败] {source}：文档为空")
            passed = False
        elif not first_line.startswith("# "):
            print(f"[失败] {source}：首行应以 '# ' 开头")
            passed = False
        else:
            print(f"[通过] {source}（{len(content)} 字符）")

    if len(paths) < 7:
        print("\n[失败] 文档不足 7 篇，请检查前两篇是否保存在 docs/ 中。")

    print("\n第二阶段检查：" + ("通过" if passed else "未通过"))
    return passed


def main() -> int:
    create_documents()
    return 0 if check_documents() else 1


if __name__ == "__main__":
    raise SystemExit(main())