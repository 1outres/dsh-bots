import type { ChatAssistantStep, ChatCall, ChatToolData } from "../dsh/chat"
import { toolRowModel } from "./tool-row"

export type ProcessEntry =
  | {
      readonly kind: "reasoning"
      readonly key: string
      readonly text: string
      readonly running: boolean
    }
  | { readonly kind: "text"; readonly key: string; readonly text: string }
  | { readonly kind: "tool"; readonly key: string; readonly call: ChatCall }
  | {
      readonly kind: "tool-failures"
      readonly key: string
      readonly name: string
      readonly calls: readonly ChatCall[]
    }

function stepEntries(
  step: ChatAssistantStep,
  roots: ReadonlyMap<string, ChatCall>,
  used: Set<string>,
): readonly ProcessEntry[] {
  const hasTool = step.blocks.some((block) => block.kind === "tool-call")
  const running = step.status === "running"
  return step.blocks.flatMap((block, index): readonly ProcessEntry[] => {
    const key = `${step.turn}:${step.step}:${index}`
    switch (block.kind) {
      case "reasoning":
        return block.text.trim() === ""
          ? []
          : [
              {
                kind: "reasoning",
                key,
                text: block.text,
                running: running && index === step.blocks.length - 1,
              },
            ]
      case "text":
        return hasTool && !running && block.text.trim() !== ""
          ? [{ kind: "text", key, text: block.text }]
          : []
      case "tool-call": {
        const call = roots.get(block.callId)
        if (call === undefined) return []
        used.add(block.callId)
        return [{ kind: "tool", key: block.callId, call }]
      }
      default:
        return []
    }
  })
}

export function processEntries(
  steps: readonly ChatAssistantStep[],
  tools: readonly ChatToolData[],
): readonly ProcessEntry[] {
  const roots = new Map(tools.map((tool) => [tool.root.callId, tool.root]))
  const used = new Set<string>()
  const ordered = [...steps].sort((a, b) => a.step - b.step)
  const staged = ordered.flatMap((step) => stepEntries(step, roots, used))
  const rest = tools
    .filter((tool) => !used.has(tool.root.callId))
    .map((tool): ProcessEntry => ({ kind: "tool", key: tool.root.callId, call: tool.root }))
  return groupToolFailures([...staged, ...rest])
}

function groupToolFailures(entries: readonly ProcessEntry[]): readonly ProcessEntry[] {
  const grouped: ProcessEntry[] = []
  for (const entry of entries) {
    if (entry.kind !== "tool") {
      grouped.push(entry)
      continue
    }
    const model = toolRowModel(entry.call)
    if (model.state !== "error") {
      grouped.push(entry)
      continue
    }
    const last = grouped.at(-1)
    if (last?.kind === "tool-failures" && last.name === model.name) {
      grouped[grouped.length - 1] = { ...last, calls: [...last.calls, entry.call] }
      continue
    }
    grouped.push({
      kind: "tool-failures",
      key: entry.key,
      name: model.name,
      calls: [entry.call],
    })
  }
  return grouped.map((entry) =>
    entry.kind === "tool-failures" && entry.calls.length === 1
      ? { kind: "tool", key: entry.key, call: entry.calls[0] as ChatCall }
      : entry,
  )
}
