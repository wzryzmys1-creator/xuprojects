from pathlib import Path

files = [
    Path("docs/LangGraph是什么？它与LangChain有什么关系？.md"),
    Path("docs/LangGraph的核心概念有哪些？图、节点、边的作用是什么？.md"),
]

for path in files:
    text = path.read_text(encoding="utf-8-sig")
    lines = text.splitlines()

    if not lines:
        print(f"文件为空：{path}")
        continue

    title = lines[0].lstrip("\ufeff \t\\")
    if title.startswith("#"):
        title = "# " + title[1:].lstrip()
    else:
        print(f"首行不是标题：{path} -> {lines[0]!r}")
        continue

    lines[0] = title
    path.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"已修复：{path}")
