import type { ChatAssistantStep, ChatCall, ChatToolData } from "../dsh/chat"

export type ProcessEntry =
  | {
      readonly kind: "reasoning"
      readonly key: string
      readonly text: string
      readonly running: boolean
    }
  | { readonly kind: "text"; readonly key: string; readonly text: string }
  | { readonly kind: "tool"; readonly key: string; readonly call: ChatCall }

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
  return [...staged, ...rest]
}
