import MarkdownItFactory, { type Env, type MarkdownIt, type StateInline } from "markdown-it"
import {
  type MarkdownNode,
  type MarkdownNodeOptions,
  markdownBlocks,
  markdownInlines,
  NOTE_LINK_TOKEN,
} from "./markdown-nodes"

export { safeHref } from "./markdown-links"
export type { MarkdownAlign, MarkdownNode } from "./markdown-nodes"

export const MARKDOWN_RENDER_LIMIT = 256 * 1024

export interface MarkdownOptions {
  readonly noteLinks?: boolean
  readonly breaks?: boolean
}

interface MarkdownEnv extends Env {
  noteLinks?: boolean
}

const NOTE_LINK = /\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/y

function noteRule(state: StateInline, silent: boolean): boolean {
  if (state.env.noteLinks !== true) return false
  if (!state.src.startsWith("[[", state.pos)) return false
  NOTE_LINK.lastIndex = state.pos
  const match = NOTE_LINK.exec(state.src)
  if (match === null) return false
  if (!silent) {
    const token = state.push(NOTE_LINK_TOKEN, "", 0)
    token.meta = {
      target: (match[1] as string).trim(),
      ...(match[2] === undefined ? {} : { text: match[2] }),
    }
  }
  state.pos += match[0].length
  return true
}

function createParser(): MarkdownIt {
  const parser = new MarkdownItFactory({ html: false, linkify: true })
  parser.enable(["table", "strikethrough"])
  parser.inline.ruler.before("link", NOTE_LINK_TOKEN, noteRule)
  return parser
}

const MARKDOWN = createParser()

function envOf(options: MarkdownOptions): MarkdownEnv {
  return { noteLinks: options.noteLinks === true }
}

function nodeOptionsOf(options: MarkdownOptions): MarkdownNodeOptions {
  return { breaks: options.breaks === true }
}

export function markdownNodes(
  source: string,
  options: MarkdownOptions = {},
): readonly MarkdownNode[] {
  return markdownBlocks(MARKDOWN.parse(source, envOf(options)), nodeOptionsOf(options))
}

export function inlineNodes(
  source: string,
  options: MarkdownOptions = {},
): readonly MarkdownNode[] {
  const inline = MARKDOWN.parseInline(source, envOf(options))[0]
  if (inline === undefined || inline.children === null) return []
  return markdownInlines(inline.children, nodeOptionsOf(options))
}
