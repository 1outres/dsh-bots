import type { Token } from "markdown-it"
import { safeHref, safeImageSrc } from "./markdown-links"

export type MarkdownAlign = "left" | "center" | "right"

export type MarkdownNode =
  | {
      readonly kind: "heading"
      readonly level: 1 | 2 | 3 | 4 | 5 | 6
      readonly children: readonly MarkdownNode[]
    }
  | { readonly kind: "paragraph"; readonly children: readonly MarkdownNode[] }
  | {
      readonly kind: "list"
      readonly ordered: boolean
      readonly start?: number
      readonly items: readonly (readonly MarkdownNode[])[]
    }
  | { readonly kind: "code"; readonly language?: string; readonly text: string }
  | { readonly kind: "quote"; readonly blocks: readonly MarkdownNode[] }
  | {
      readonly kind: "table"
      readonly align: readonly (MarkdownAlign | undefined)[]
      readonly head: readonly (readonly MarkdownNode[])[]
      readonly rows: readonly (readonly (readonly MarkdownNode[])[])[]
    }
  | { readonly kind: "rule" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "inlineCode"; readonly text: string }
  | { readonly kind: "strong"; readonly children: readonly MarkdownNode[] }
  | { readonly kind: "em"; readonly children: readonly MarkdownNode[] }
  | { readonly kind: "strike"; readonly children: readonly MarkdownNode[] }
  | { readonly kind: "link"; readonly href?: string; readonly children: readonly MarkdownNode[] }
  | { readonly kind: "image"; readonly src?: string; readonly alt: string; readonly title?: string }
  | { readonly kind: "note"; readonly target: string; readonly text?: string }
  | { readonly kind: "break" }

export const NOTE_LINK_TOKEN = "dshb_note"

export interface NoteLinkMeta {
  readonly target: string
  readonly text?: string
}

export interface MarkdownNodeOptions {
  readonly breaks?: boolean
}

interface ParsedBlocks {
  readonly nodes: MarkdownNode[]
  readonly next: number
}

interface ParsedTable {
  readonly node: Extract<MarkdownNode, { kind: "table" }>
  readonly next: number
}

interface InlineFrame {
  readonly children: MarkdownNode[]
  readonly build: (children: readonly MarkdownNode[]) => MarkdownNode
}

export function markdownBlocks(
  tokens: readonly Token[],
  options: MarkdownNodeOptions = {},
): readonly MarkdownNode[] {
  return parseBlocks(tokens, 0, undefined, options).nodes
}

export function markdownInlines(
  tokens: readonly Token[],
  options: MarkdownNodeOptions = {},
): readonly MarkdownNode[] {
  return inlineChildren(tokens, options)
}

function parseBlocks(
  tokens: readonly Token[],
  start: number,
  stop: string | undefined,
  options: MarkdownNodeOptions,
): ParsedBlocks {
  const nodes: MarkdownNode[] = []
  let index = start
  while (index < tokens.length) {
    const token = tokens[index]
    if (token === undefined) break
    if (token.type === stop) return { nodes, next: index + 1 }
    switch (token.type) {
      case "heading_open": {
        const inline = tokenAt(tokens, index + 1, "inline")
        tokenAt(tokens, index + 2, "heading_close")
        nodes.push({
          kind: "heading",
          level: headingLevel(token.tag),
          children: inlineChildren(inline.children ?? [], options),
        })
        index += 3
        break
      }
      case "paragraph_open": {
        const inline = tokenAt(tokens, index + 1, "inline")
        tokenAt(tokens, index + 2, "paragraph_close")
        const children = inlineChildren(inline.children ?? [], options)
        if (token.hidden) {
          nodes.push(...children)
        } else {
          nodes.push({ kind: "paragraph", children })
        }
        index += 3
        break
      }
      case "fence":
      case "code_block": {
        const language = codeLanguage(token.info)
        nodes.push({
          kind: "code",
          ...(language === undefined ? {} : { language }),
          text: withoutFinalNewline(token.content),
        })
        index += 1
        break
      }
      case "blockquote_open": {
        const inner = parseBlocks(tokens, index + 1, "blockquote_close", options)
        nodes.push({ kind: "quote", blocks: inner.nodes })
        index = inner.next
        break
      }
      case "bullet_list_open":
      case "ordered_list_open": {
        const parsed = parseList(tokens, index, options)
        nodes.push(parsed.node)
        index = parsed.next
        break
      }
      case "table_open": {
        const parsed = parseTable(tokens, index, options)
        nodes.push(parsed.node)
        index = parsed.next
        break
      }
      case "hr": {
        nodes.push({ kind: "rule" })
        index += 1
        break
      }
      case "reference_definition": {
        index += 1
        break
      }
      default:
        throw new Error(`Unsupported markdown block token: ${token.type}`)
    }
  }
  return { nodes, next: index }
}

function parseList(
  tokens: readonly Token[],
  start: number,
  options: MarkdownNodeOptions,
): { readonly node: Extract<MarkdownNode, { kind: "list" }>; readonly next: number } {
  const opening = tokens[start]
  if (opening === undefined) throw new Error("Markdown list without its opening token")
  const ordered = opening.type === "ordered_list_open"
  const close = ordered ? "ordered_list_close" : "bullet_list_close"
  const items: MarkdownNode[][] = []
  let index = start + 1
  while (tokens[index]?.type !== close) {
    tokenAt(tokens, index, "list_item_open")
    const item = parseBlocks(tokens, index + 1, "list_item_close", options)
    items.push(item.nodes)
    index = item.next
  }
  const listStart = ordered ? startOfList(opening) : undefined
  return {
    node: {
      kind: "list",
      ordered,
      ...(listStart === undefined ? {} : { start: listStart }),
      items,
    },
    next: index + 1,
  }
}

function parseTable(
  tokens: readonly Token[],
  start: number,
  options: MarkdownNodeOptions,
): ParsedTable {
  let index = start + 1
  let align: (MarkdownAlign | undefined)[] = []
  let head: MarkdownNode[][] = []
  let rowAlign: (MarkdownAlign | undefined)[] = []
  const rows: MarkdownNode[][][] = []
  let inHead = false
  let row: MarkdownNode[][] | undefined
  while (index < tokens.length) {
    const token = tokens[index]
    if (token === undefined) break
    switch (token.type) {
      case "table_close":
        return { node: { kind: "table", align, head, rows }, next: index + 1 }
      case "thead_open":
        inHead = true
        index += 1
        break
      case "thead_close":
        inHead = false
        index += 1
        break
      case "tbody_open":
      case "tbody_close":
        index += 1
        break
      case "tr_open":
        row = []
        rowAlign = []
        index += 1
        break
      case "tr_close": {
        if (row === undefined) throw new Error("Markdown table row without cells")
        if (inHead) {
          head = row
          align = rowAlign
        } else {
          rows.push(row)
        }
        row = undefined
        rowAlign = []
        index += 1
        break
      }
      case "th_open":
      case "td_open": {
        if (row === undefined) throw new Error("Markdown table cell outside a row")
        if (token.type === "th_open") rowAlign.push(alignmentOf(token))
        const inline = tokenAt(tokens, index + 1, "inline")
        tokenAt(tokens, index + 2, token.type === "th_open" ? "th_close" : "td_close")
        row.push(inlineChildren(inline.children ?? [], options))
        index += 3
        break
      }
      default:
        throw new Error(`Unsupported markdown table token: ${token.type}`)
    }
  }
  throw new Error("Unclosed markdown table")
}

function inlineChildren(tokens: readonly Token[], options: MarkdownNodeOptions): MarkdownNode[] {
  const root: MarkdownNode[] = []
  const frames: InlineFrame[] = []
  const childrenOf = (): MarkdownNode[] => frames.at(-1)?.children ?? root
  const push = (node: MarkdownNode): void => {
    childrenOf().push(node)
  }
  const pushText = (text: string): void => {
    if (text === "") return
    const children = childrenOf()
    const last = children.at(-1)
    if (last?.kind === "text") {
      children[children.length - 1] = { kind: "text", text: last.text + text }
      return
    }
    children.push({ kind: "text", text })
  }
  const open = (build: (children: readonly MarkdownNode[]) => MarkdownNode): void => {
    frames.push({ children: [], build })
  }
  const close = (): void => {
    const frame = frames.pop()
    if (frame === undefined) throw new Error("Unbalanced markdown inline tokens")
    push(frame.build(frame.children))
  }
  for (const token of tokens) {
    switch (token.type) {
      case "text":
        pushText(token.content)
        break
      case "softbreak":
        if (options.breaks === true) {
          push({ kind: "break" })
        } else {
          pushText("\n")
        }
        break
      case "hardbreak":
        push({ kind: "break" })
        break
      case "code_inline":
        push({ kind: "inlineCode", text: token.content })
        break
      case "strong_open":
        open((children) => ({ kind: "strong", children }))
        break
      case "em_open":
        open((children) => ({ kind: "em", children }))
        break
      case "s_open":
        open((children) => ({ kind: "strike", children }))
        break
      case "link_open": {
        const href = safeHref(stringAttr(token, "href") ?? "")
        open((children) => ({
          kind: "link",
          ...(href === undefined ? {} : { href }),
          children,
        }))
        break
      }
      case "strong_close":
      case "em_close":
      case "s_close":
      case "link_close":
        close()
        break
      case "image":
        push(imageNode(token))
        break
      case NOTE_LINK_TOKEN:
        push(noteNode(token))
        break
      default:
        throw new Error(`Unsupported markdown inline token: ${token.type}`)
    }
  }
  if (frames.length > 0) throw new Error("Unclosed markdown inline tokens")
  return root
}

function imageNode(token: Token): MarkdownNode {
  const raw = stringAttr(token, "src")
  const src = raw === undefined ? undefined : safeImageSrc(raw)
  const title = stringAttr(token, "title")
  return {
    kind: "image",
    ...(src === undefined ? {} : { src }),
    alt: token.content,
    ...(title === undefined ? {} : { title }),
  }
}

function noteNode(token: Token): MarkdownNode {
  const meta = token.meta as Partial<NoteLinkMeta> | null
  if (typeof meta?.target !== "string") throw new Error("Markdown note token without a target")
  return {
    kind: "note",
    target: meta.target,
    ...(meta.text === undefined ? {} : { text: meta.text }),
  }
}

function tokenAt(tokens: readonly Token[], index: number, type: string): Token {
  const token = tokens[index]
  if (token?.type !== type) {
    throw new Error(`Expected markdown token ${type} at ${index}, got ${token?.type ?? "nothing"}`)
  }
  return token
}

function stringAttr(token: Token, name: string): string | undefined {
  const value = token.attrGet(name)
  return typeof value === "string" ? value : undefined
}

function startOfList(token: Token): number | undefined {
  const start = token.attrGet("start")
  return start === null ? undefined : Number(start)
}

function headingLevel(tag: string): 1 | 2 | 3 | 4 | 5 | 6 {
  switch (tag) {
    case "h1":
      return 1
    case "h2":
      return 2
    case "h3":
      return 3
    case "h4":
      return 4
    case "h5":
      return 5
    case "h6":
      return 6
    default:
      throw new Error(`Unsupported markdown heading tag: ${tag}`)
  }
}

function alignmentOf(token: Token): MarkdownAlign | undefined {
  const style = stringAttr(token, "style")
  if (style === undefined) return undefined
  const match = /text-align:\s*(left|center|right)/.exec(style)
  if (match === null) return undefined
  return match[1] as MarkdownAlign
}

function codeLanguage(info: string): string | undefined {
  const trimmed = info.trim()
  if (trimmed === "") return undefined
  return trimmed.split(/\s+/u)[0]
}

function withoutFinalNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text
}
