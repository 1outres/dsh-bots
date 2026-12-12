import type { ChatCall, ChatContentBlock } from "../dsh/chat"
import { classifyTool, type DshToolVariant } from "./tool-kind"

export type ToolRowState = "preparing" | "running" | "ok" | "error" | "stopped"

export interface ToolRowModel {
  readonly name: string
  readonly variant: DshToolVariant
  readonly state: ToolRowState
  readonly summary: string
  readonly input: string | null
  readonly output: string | null
}

const SUMMARY_KEYS: Readonly<Record<DshToolVariant, readonly string[]>> = {
  bash: ["description", "command"],
  read: ["path", "file_path", "url"],
  search: ["query", "pattern", "url"],
  write: ["path", "file_path"],
  edit: ["path", "file_path"],
  code: ["description"],
  others: [],
}

const firstLine = (text: string) => {
  const newline = text.indexOf("\n")
  return newline === -1 ? text : text.slice(0, newline)
}

function parsedArgs(argsRaw: string): Record<string, unknown> | string | undefined {
  try {
    const parsed: unknown = JSON.parse(argsRaw)
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return argsRaw
  }
}

const textOf = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined)

function summaryOf(variant: DshToolVariant, argsRaw: string): string {
  const parsed = parsedArgs(argsRaw)
  if (parsed === undefined) return firstLine(argsRaw)
  if (typeof parsed === "string") return firstLine(parsed)
  const queries = parsed.queries
  if (variant === "search" && Array.isArray(queries)) {
    const listed = queries.flatMap((query) => (textOf(query) === undefined ? [] : [String(query)]))
    if (listed.length > 0) return listed.map(firstLine).join(", ")
  }
  const picked = SUMMARY_KEYS[variant].map((key) => textOf(parsed[key])).find((text) => text)
  if (picked !== undefined) return firstLine(picked)
  const any = Object.values(parsed)
    .map(textOf)
    .find((text) => text)
  return firstLine(any ?? argsRaw)
}

function inputOf(variant: DshToolVariant, argsRaw: string): string {
  const parsed = parsedArgs(argsRaw)
  if (parsed === undefined || typeof parsed === "string") return argsRaw
  const code = textOf(parsed.code)
  if (variant === "code" && code !== undefined) return code
  return JSON.stringify(parsed, null, 2)
}

const blockText = (block: ChatContentBlock) =>
  block.text === undefined ? JSON.stringify(block, null, 2) : block.text

function argsRawOf(call: ChatCall): string | null {
  if ("kind" in call) return call.call?.argsRaw ?? ""
  return call.phase === "start" ? call.argsRaw : null
}

function stateOf(call: ChatCall): ToolRowState {
  if (!("kind" in call)) return call.phase === "preparing" ? "preparing" : "running"
  if (call.error?.code === "interrupted") return "stopped"
  const stopped =
    typeof call.meta === "object" &&
    call.meta !== null &&
    (call.meta as Record<string, unknown>).stopped === true
  return call.isError || stopped ? "error" : "ok"
}

function outputOf(call: ChatCall): string | null {
  if (!("kind" in call)) return null
  const parts = call.content.map(blockText)
  if (parts.length === 0 && call.error !== undefined) {
    parts.push(`${call.error.name}: ${call.error.code}`)
  }
  if (parts.length === 0) return null
  return parts.reduce(
    (text, part, index) => text + (index === 0 || text.endsWith("\n") ? "" : "\n") + part,
    "",
  )
}

export function toolRowModel(call: ChatCall): ToolRowModel {
  const variant = classifyTool(call.name)
  const argsRaw = argsRawOf(call)
  const hasArgs = argsRaw !== null && argsRaw !== ""
  const output = outputOf(call)
  return {
    name: call.name,
    variant,
    state: stateOf(call),
    summary: hasArgs ? summaryOf(variant, argsRaw) : "",
    input: hasArgs ? inputOf(variant, argsRaw) : null,
    output: output === "" ? null : output,
  }
}
