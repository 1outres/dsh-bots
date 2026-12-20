import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ToolDefinition, ToolRegistry } from "@deepseek-ai/dsh-tools"
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"

export type AgentToolAvailability = (agent: Agent) => boolean

interface Offer {
  readonly definition: ToolDefinition
  readonly available: AgentToolAvailability
}

export class AgentTools {
  private readonly registry = new AgentToolRegistry()
  private readonly offers = new Map<string, Offer>()
  private readonly agents = new Set<Agent>()
  private readonly shown = new WeakMap<Agent, string>()
  private readonly listeners = new Set<() => void>()
  private batchDepth = 0
  private batchChanged = false

  get entries(): Pick<ToolRegistry, "get" | "getAll"> {
    return this.registry
  }

  register(definition: ToolDefinition, available: AgentToolAvailability): () => void {
    if (this.offers.has(definition.name)) {
      throw new Error(`tool "${definition.name}" is already offered here`)
    }
    const dispose = this.registry.register(definition)
    this.offers.set(definition.name, { definition, available })
    this.refreshAgents()
    return () => {
      this.offers.delete(definition.name)
      dispose()
      this.refreshAgents()
    }
  }

  batch(work: () => void): void {
    this.batchDepth += 1
    try {
      work()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.batchChanged) {
        this.batchChanged = false
        this.refreshAll()
      }
    }
  }

  refresh(agent: Agent): void {
    this.agents.add(agent)
    const names: string[] = []
    for (const offer of this.offers.values()) {
      if (offer.available(agent)) names.push(offer.definition.name)
    }
    const key = names.join("\u0000")
    if (this.shown.get(agent) === key) return
    this.shown.set(agent, key)
    this.registry.set(agent, names)
    for (const listener of [...this.listeners]) listener()
  }

  refreshAll(): void {
    for (const agent of [...this.agents]) this.refresh(agent)
  }

  forget(agent: Agent): void {
    this.agents.delete(agent)
  }

  offered(agent: object): readonly ToolDefinition[] {
    return this.registry.getAll(agent)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private refreshAgents(): void {
    if (this.batchDepth > 0) {
      this.batchChanged = true
      return
    }
    for (const agent of this.agents) this.refresh(agent)
  }
}
