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

interface RegisteredTool {
  readonly definition: ToolDefinition
  readonly dispose: () => void
}

interface GroupOffer {
  readonly kind: "group"
  definitions: readonly ToolDefinition[]
  readonly available: AgentToolGroupAvailability
}

type Offer = SingleOffer | GroupOffer

export interface AgentToolGroup {
  replace(definitions: readonly ToolDefinition[]): void
  dispose(): void
}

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
  ): AgentToolGroup {
    const registered = new Map<string, RegisteredTool>()
    this.reconcile(registered, definitions)
    const offer: GroupOffer = { kind: "group", definitions: [...definitions], available }
    this.offers.push(offer)
    this.refreshAgents()
    let closed = false
    return {
      replace: (next) => {
        if (closed) throw new Error("this tool group is disposed")
        if (!this.reconcile(registered, next)) return
        offer.definitions = [...next]
        this.refreshAgents()
      },
      dispose: () => {
        if (closed) return
        closed = true
        const index = this.offers.indexOf(offer)
        if (index !== -1) this.offers.splice(index, 1)
        this.reconcile(registered, [])
        this.refreshAgents()
      },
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

  private reconcile(
    registered: Map<string, RegisteredTool>,
    definitions: readonly ToolDefinition[],
  ): boolean {
    const wanted = new Map<string, ToolDefinition>()
    for (const definition of definitions) {
      const { name } = definition
      if (wanted.has(name) || (this.names.has(name) && !registered.has(name))) {
        throw new Error(`tool "${name}" is already offered here`)
      }
      wanted.set(name, definition)
    }
    const dropped = [...registered.values()].filter(
      ({ definition }) => wanted.get(definition.name) !== definition,
    )
    const added = definitions.filter(
      (definition) => registered.get(definition.name)?.definition !== definition,
    )
    if (dropped.length === 0 && added.length === 0) return false
    for (const { definition } of dropped) this.withdraw(registered, definition.name)
    const done: string[] = []
    try {
      for (const definition of added) {
        this.offer(registered, definition)
        done.push(definition.name)
      }
    } catch (error) {
      for (const name of done) this.withdraw(registered, name)
      for (const { definition } of dropped) this.offer(registered, definition)
      throw error
    }
    return true
  }

  private offer(registered: Map<string, RegisteredTool>, definition: ToolDefinition): void {
    const dispose = this.registry.register(definition)
    registered.set(definition.name, { definition, dispose })
    this.names.add(definition.name)
  }

  private withdraw(registered: Map<string, RegisteredTool>, name: string): void {
    registered.get(name)?.dispose()
    registered.delete(name)
    this.names.delete(name)
  }

  private refreshAgents(): void {
    if (this.batchDepth > 0) {
      this.batchChanged = true
      return
    }
    for (const agent of this.agents) this.refresh(agent)
  }
}
