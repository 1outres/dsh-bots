import type { Agent } from "@deepseek-ai/dsh-agent"
import type { ToolDefinition, ToolRegistry } from "@deepseek-ai/dsh-tools"
import { AgentToolRegistry } from "@deepseek-ai/dsh-tools/pipeline"

export type AgentToolAvailability = (agent: Agent) => boolean

export type AgentToolGroupAvailability = (agent: Agent) => ReadonlySet<string>

interface SingleOffer {
  readonly kind: "single"
  readonly definition: ToolDefinition
  readonly available: AgentToolAvailability
}

interface GroupOffer {
  readonly kind: "group"
  readonly definitions: readonly ToolDefinition[]
  readonly available: AgentToolGroupAvailability
}

type Offer = SingleOffer | GroupOffer

export class AgentTools {
  private readonly registry = new AgentToolRegistry()
  private readonly offers: Offer[] = []
  private readonly names = new Set<string>()
  private readonly agents = new Set<Agent>()
  private readonly shown = new WeakMap<Agent, string>()
  private readonly listeners = new Set<() => void>()
  private batchDepth = 0
  private batchChanged = false

  get entries(): Pick<ToolRegistry, "get" | "getAll"> {
    return this.registry
  }

  register(definition: ToolDefinition, available: AgentToolAvailability): () => void {
    if (this.names.has(definition.name)) {
      throw new Error(`tool "${definition.name}" is already offered here`)
    }
    const dispose = this.registry.register(definition)
    const offer: SingleOffer = { kind: "single", definition, available }
    this.names.add(definition.name)
    this.offers.push(offer)
    this.refreshAgents()
    let closed = false
    return () => {
      if (closed) return
      closed = true
      const index = this.offers.indexOf(offer)
      if (index !== -1) this.offers.splice(index, 1)
      this.names.delete(definition.name)
      dispose()
      this.refreshAgents()
    }
  }

  registerGroup(
    definitions: readonly ToolDefinition[],
    available: AgentToolGroupAvailability,
  ): () => void {
    const group = [...definitions]
    const groupNames = new Set<string>()
    for (const definition of group) {
      if (this.names.has(definition.name) || groupNames.has(definition.name)) {
        throw new Error(`tool "${definition.name}" is already offered here`)
      }
      groupNames.add(definition.name)
    }
    const disposers: (() => void)[] = []
    try {
      for (const definition of group) disposers.push(this.registry.register(definition))
    } catch (error) {
      for (const dispose of [...disposers].reverse()) dispose()
      throw error
    }
    for (const name of groupNames) this.names.add(name)
    const offer: GroupOffer = { kind: "group", definitions: group, available }
    this.offers.push(offer)
    this.refreshAgents()
    let closed = false
    return () => {
      if (closed) return
      closed = true
      const index = this.offers.indexOf(offer)
      if (index !== -1) this.offers.splice(index, 1)
      for (const name of groupNames) this.names.delete(name)
      for (const dispose of [...disposers].reverse()) dispose()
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
      if (offer.kind === "single") {
        if (offer.available(agent)) names.push(offer.definition.name)
        continue
      }
      if (offer.definitions.length === 0) continue
      const available = offer.available(agent)
      for (const definition of offer.definitions) {
        if (available.has(definition.name)) names.push(definition.name)
      }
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
