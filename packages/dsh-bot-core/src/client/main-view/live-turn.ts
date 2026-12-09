import type { ChatCall, ChatPartial, ChatRunningCall, ChatToolData } from "../dsh/chat"
import { type ConnectorName, type ToolKind, toolKindOf } from "./tool-kind"

export type LiveStep =
  | { readonly kind: "thinking" }
  | { readonly kind: "writing" }
  | { readonly kind: "tool"; readonly tool: ToolKind }

export interface LiveTurnSource {
  readonly turn: number
  readonly partial: ChatPartial | null
  readonly running: readonly ChatRunningCall[]
  readonly tools: readonly ChatToolData[]
}

const isRunning = (call: ChatCall): call is ChatRunningCall => !("kind" in call)

function deepest(call: ChatCall): ChatCall {
  const last = call.subCalls.filter(isRunning).at(-1)
  return last === undefined ? call : deepest(last)
}

function toolStep(name: string, connectors: readonly ConnectorName[]): LiveStep {
  return { kind: "tool", tool: toolKindOf(name, connectors) }
}

function partialStep(
  source: LiveTurnSource,
  partial: ChatPartial,
  connectors: readonly ConnectorName[],
): LiveStep | undefined {
  const last = partial.blocks.at(-1)
  switch (last?.kind) {
    case "text":
      return last.text.trim() === "" ? undefined : { kind: "writing" }
    case "reasoning":
      return { kind: "thinking" }
    case "tool-call": {
      const call = source.running.find((candidate) => candidate.callId === last.callId)
      return toolStep(call === undefined ? last.name : deepest(call).name, connectors)
    }
    default:
      return undefined
  }
}

export function liveStep(source: LiveTurnSource, connectors: readonly ConnectorName[]): LiveStep {
  const { partial } = source
  if (partial !== null && partial.turn === source.turn) {
    const step = partialStep(source, partial, connectors)
    if (step !== undefined) return step
  }
  const running = source.running.filter((call) => call.turn === source.turn).at(-1)
  if (running !== undefined) return toolStep(deepest(running).name, connectors)
  const last = source.tools.at(-1)
  return last === undefined ? { kind: "thinking" } : toolStep(deepest(last.root).name, connectors)
}

export function streamedText(source: LiveTurnSource): string | undefined {
  const { partial } = source
  if (partial === null || partial.turn !== source.turn) return undefined
  const text = partial.blocks
    .flatMap((block) => (block.kind === "text" && block.text.trim() !== "" ? [block.text] : []))
    .join("\n\n")
  return text === "" ? undefined : text
}
