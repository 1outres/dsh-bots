const INLINE_TYPES = new Set([
  "text",
  "mention",
  "emoji",
  "hard_break",
  "br",
  "math_inline",
  "image",
])

type Node = {
  readonly type?: unknown
  readonly text?: unknown
  readonly attrs?: Readonly<Record<string, unknown>>
  readonly content?: unknown
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const childrenOf = (node: Node): readonly Node[] =>
  Array.isArray(node.content) ? node.content.filter(isNode) : []

const attr = (node: Node, name: string) => {
  const value = node.attrs?.[name]
  return typeof value === "string" ? value : ""
}

function inlineText(node: Node): string {
  switch (node.type) {
    case "text":
      return typeof node.text === "string" ? node.text : ""
    case "mention":
      return `@${attr(node, "label")}`
    case "emoji":
      return `:${attr(node, "data-name")}:`
    case "hard_break":
    case "br":
      return "\n"
    case "math_inline":
      return `$${childrenOf(node).map(inlineText).join("")}$`
    case "image":
      return `[image ${attr(node, "alt")}]`
    default:
      return blockText(node)
  }
}

function blockText(node: Node): string {
  const children = childrenOf(node)
  if (children.length === 0) {
    return typeof node.type === "string" &&
      !INLINE_TYPES.has(node.type) &&
      node.type !== "paragraph"
      ? `[${node.type}]`
      : ""
  }
  const lines: string[] = []
  let line = ""
  for (const child of children) {
    if (typeof child.type === "string" && INLINE_TYPES.has(child.type)) {
      line += inlineText(child)
      continue
    }
    if (line !== "") lines.push(line)
    line = ""
    lines.push(blockText(child))
  }
  if (line !== "") lines.push(line)
  return lines.join("\n")
}

export function proseMirrorText(document: unknown): string {
  return isNode(document) ? blockText(document).trim() : ""
}
