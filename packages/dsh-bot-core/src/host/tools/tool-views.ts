import type { ToolDefinition } from "@deepseek-ai/dsh-tools"
import type { BotAgentToolSource, BotToolView, ToolViewAgent } from "../../internal"

interface AttachedView {
  readonly revision: string
  readonly view: BotToolView
}

export interface ToolViewKeeper {
  attach(botId: string, token: string, view: BotToolView): () => void
  attachAgentTools(botId: string, token: string, registry: BotAgentToolSource): () => void
  viewOf(agent: ToolViewAgent): BotToolView | undefined
  offered(agent: ToolViewAgent): readonly ToolDefinition[] | undefined
  subscribe(listener: () => void): () => void
}

const revisionOf = (botId: string, token: string) => `${botId}\u0000${token}`

export function createToolViewKeeper(): ToolViewKeeper {
  const views = new Set<AttachedView>()
  const agentTools = new Map<string, Set<BotAgentToolSource>>()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const attachedOf = (agent: ToolViewAgent) => {
    for (const attached of views) {
      if (attached.view.owns(agent)) return attached
    }
    return undefined
  }
  return {
    attach(botId, token, view) {
      const attached: AttachedView = { revision: revisionOf(botId, token), view }
      views.add(attached)
      notify()
      return () => {
        if (views.delete(attached)) notify()
      }
    },
    attachAgentTools(botId, token, registry) {
      const revision = revisionOf(botId, token)
      const sources = agentTools.get(revision) ?? new Set<BotAgentToolSource>()
      sources.add(registry)
      agentTools.set(revision, sources)
      const unsubscribe = registry.subscribe(notify)
      notify()
      return () => {
        unsubscribe()
        if (!sources.delete(registry)) return
        if (sources.size === 0 && agentTools.get(revision) === sources) agentTools.delete(revision)
        notify()
      }
    },
    viewOf: (agent) => attachedOf(agent)?.view,
    offered(agent) {
      const attached = attachedOf(agent)
      if (attached === undefined) return undefined
      const sources = [...(agentTools.get(attached.revision) ?? [])]
      return [...attached.view.shared(), ...sources.flatMap((source) => source.offered(agent))]
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
