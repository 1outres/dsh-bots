import type { ChatAssistantStep, ChatCall, ChatRunningCall, ChatToolData } from "../dsh/chat"
import { type ConnectorName, type ToolKind, toolKindOf } from "./tool-kind"

export type LiveStep =
  | { readonly kind: "thinking" }
  | { readonly kind: "writing" }
  | { readonly kind: "tool"; readonly tool: ToolKind }

export interface LiveTurnSource {
  readonly steps: readonly ChatAssistantStep[]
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

function streamingStep(source: LiveTurnSource): ChatAssistantStep | undefined {
  return source.steps.filter((step) => step.status === "running").at(-1)
}

function runningCalls(source: LiveTurnSource): readonly ChatRunningCall[] {
  return source.tools.map((tool) => tool.root).filter(isRunning)
}

function stepOf(
  source: LiveTurnSource,
  streaming: ChatAssistantStep,
  connectors: readonly ConnectorName[],
): LiveStep | undefined {
  const last = streaming.blocks.at(-1)
  switch (last?.kind) {
    case "text":
      return last.text.trim() === "" ? undefined : { kind: "writing" }
    case "reasoning":
      return { kind: "thinking" }
    case "tool-call": {
      const call = runningCalls(source).find((candidate) => candidate.callId === last.callId)
      return toolStep(call === undefined ? last.name : deepest(call).name, connectors)
    }
    default:
      return undefined
  }
}

export function liveStep(source: LiveTurnSource, connectors: readonly ConnectorName[]): LiveStep {
  const streaming = streamingStep(source)
  const step = streaming === undefined ? undefined : stepOf(source, streaming, connectors)
  if (step !== undefined) return step
  const running = runningCalls(source).at(-1)
  if (running !== undefined) return toolStep(deepest(running).name, connectors)
  const last = source.tools.at(-1)
  return last === undefined ? { kind: "thinking" } : toolStep(deepest(last.root).name, connectors)
}

export function streamedText(source: LiveTurnSource): string | undefined {
  const streaming = streamingStep(source)
  if (streaming === undefined) return undefined
  const text = streaming.blocks
    .flatMap((block) => (block.kind === "text" && block.text.trim() !== "" ? [block.text] : []))
    .join("\n\n")
  return text === "" ? undefined : text
}
