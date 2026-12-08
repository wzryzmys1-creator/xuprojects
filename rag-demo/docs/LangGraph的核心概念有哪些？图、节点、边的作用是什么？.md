# LangGraph 的核心概念：图、节点、边和状态



\## 图：描述整个工作流



图是工作流的整体结构，描述有哪些处理步骤，

以及这些步骤之间如何连接。



LangGraph 的 StateGraph 用于定义围绕共享状态运行的图。

开发者先定义状态结构，再添加节点和边，最后编译图。

图可以包含顺序执行、条件分支和循环，不局限于直线流程。



\## 状态：节点之间共享的数据



状态是工作流执行过程中传递和更新的数据。

例如，文档问答流程可以包含 question、context 和 answer 字段，

分别保存用户问题、检索资料和生成的回答。



状态结构可以通过 TypedDict 等方式描述。

TypedDict 用于声明字段及其类型，本身不会自动完成运行时的数据校验。



节点通常返回一个字典，表示本次需要更新的状态字段，

不必把整个状态原样返回。



状态字段如何合并由该字段的 reducer 决定。

没有指定 reducer 时，字段通常采用新值替换旧值的方式更新。

如果需要累积消息或列表，应显式配置适合的 reducer，

不能假设列表字段默认会自动追加。



\## 节点：执行具体工作的函数



节点通常是一个 Python 同步或异步函数。

它读取当前状态，执行具体任务，然后返回状态更新。



例如，检索节点读取 question，返回 context。

回答节点读取 question 和 context，返回 answer。



节点不一定需要调用大语言模型。

读取文件、检查参数和执行普通计算，也可以作为节点的工作。



\## 边：决定节点之间的执行关系



普通边表示固定的后续执行关系。

例如，从 retrieve 到 generate 的普通边，

表示检索节点完成后继续执行回答节点。



条件边根据路由函数的结果选择后续节点，

适合判断资料是否充足、任务是否需要人工处理等情况。

条件边的详细写法在单独的文档中介绍。



START 和 END 是特殊标记。

START 用于连接工作流入口，END 表示某条执行路径结束。

它们不是需要开发者实现的业务函数。



\## 具体场景：两步文档问答



下面的示例展示状态、节点和普通边如何配合。

示例中的资料和回答都是固定字符串，不会真实调用模型。



```python

from typing\_extensions import TypedDict

from langgraph.graph import StateGraph, START, END





class QAState(TypedDict):

&#x20;   question: str

&#x20;   context: str

&#x20;   answer: str





def retrieve(state: QAState):

&#x20;   return {"context": "LangGraph 使用图组织有状态工作流。"}





def generate(state: QAState):

&#x20;   return {"answer": state\["context"]}





builder = StateGraph(QAState)

builder.add\_node("retrieve", retrieve)

builder.add\_node("generate", generate)



builder.add\_edge(START, "retrieve")

builder.add\_edge("retrieve", "generate")

builder.add\_edge("generate", END)



app = builder.compile()

result = app.invoke({"question": "LangGraph 有什么作用？"})

print(result\["answer"])

```



\## 容易混淆的边界



状态保存数据，节点处理数据，边决定执行关系，图组织整个流程。

这几个概念职责不同，不能相互替代。



定义图不等于已经执行图，调用 compile 也不等于执行节点。

编译后的图需要通过 invoke、stream 等方法启动运行。



工作流状态也不等于向量数据库。

状态描述当前流程的数据，Chroma 等向量数据库负责保存和检索向量。
