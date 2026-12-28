import type {
  Disposer,
  SurfaceCall,
  SurfaceTool,
  TargetKindHandle,
  ToolOutcome,
} from "@loutres/dsh-connectors/contract"

export interface BotOwnToolProvider {
  tools(botId: string, sessionClass?: string): readonly SurfaceTool[]
  call(botId: string, call: SurfaceCall): Promise<ToolOutcome>
  subscribe(botId: string, listener: () => void): Disposer
}

export interface BotTargetSurfaceDeps {
  readonly handle: TargetKindHandle
  readonly bots: {
    list(): readonly string[]
    subscribe(listener: () => void): Disposer
  }
  readonly own?: readonly BotOwnToolProvider[]
}

export interface BotTargetSurfaces {
  tools(botId: string, sessionClass?: string): readonly SurfaceTool[]
  call(botId: string, call: SurfaceCall): Promise<ToolOutcome>
  watch(botId: string, listener: (tools: readonly SurfaceTool[]) => void): Disposer
  dispose(): void
}

interface SurfaceEntry {
  readonly call: (call: SurfaceCall) => Promise<ToolOutcome>
  readonly tools: (sessionClass?: string) => readonly SurfaceTool[]
  readonly watchers: Set<(tools: readonly SurfaceTool[]) => void>
  readonly dispose: Disposer
}

export function createBotTargetSurfaces(deps: BotTargetSurfaceDeps): BotTargetSurfaces {
  const entries = new Map<string, SurfaceEntry>()
  const notify = (entry: SurfaceEntry) => {
    for (const listener of [...entry.watchers]) listener(entry.tools())
  }
  const entryOf = (botId: string): SurfaceEntry => {
    const known = entries.get(botId)
    if (known !== undefined) return known
    const view = deps.handle.surface({ kind: "bot", id: botId })
    const own = deps.own ?? []
    const entry: SurfaceEntry = {
      tools: (sessionClass) => [
        ...view.tools(sessionClass),
        ...own.flatMap((provider) => provider.tools(botId, sessionClass)),
      ],
      call: (call) => {
        const provider = own.find((candidate) =>
          candidate.tools(botId, call.sessionClass).some((tool) => tool.name === call.toolName),
        )
        return provider === undefined ? view.call(call) : provider.call(botId, call)
      },
      watchers: new Set(),
      dispose: () => {},
    }
    const offs = [
      view.subscribe(() => notify(entry)),
      ...own.map((provider) => provider.subscribe(botId, () => notify(entry))),
    ]
    const created: SurfaceEntry = {
      ...entry,
      dispose: () => {
        for (const off of offs) off()
      },
    }
    entries.set(botId, created)
    return created
  }
  const offBots = deps.bots.subscribe(() => {
    const current = new Set(deps.bots.list())
    for (const [botId, entry] of [...entries]) {
      if (current.has(botId)) continue
      notify(entry)
      entry.dispose()
      entries.delete(botId)
    }
  })
  return {
    tools: (botId, sessionClass) => entryOf(botId).tools(sessionClass),
    call: (botId, call) => entryOf(botId).call(call),
    watch(botId, listener) {
      const entry = entryOf(botId)
      entry.watchers.add(listener)
      listener(entry.tools())
      return () => {
        entry.watchers.delete(listener)
      }
    },
    dispose() {
      offBots()
      for (const entry of entries.values()) entry.dispose()
      entries.clear()
    },
  }
}
