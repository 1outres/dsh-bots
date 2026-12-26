import type { ReviewSeedEvent } from "./review-run"

export interface SeededSessionMeta {
  readonly cwd: string
  readonly agentPreset: string
  readonly parentSession: string
  readonly origin: "subagent"
}

export interface SeededSessionData {
  close(): Promise<void>
}

export interface SeededAgentServices<Setup, Handle> {
  readonly sessionData: {
    create(
      sessionId: string,
      meta: SeededSessionMeta & { readonly isSeeded: true },
      options: { readonly seed: readonly ReviewSeedEvent[]; readonly inheritedEventCount: number },
    ): Promise<SeededSessionData>
  }
  readonly agents: {
    createFromData(
      data: SeededSessionData,
      options: { readonly mode: "create"; readonly agentOptions: object; readonly setup: Setup },
    ): Promise<Handle>
  }
}

export interface SeededAgentRequest<Setup> {
  readonly sessionId: string
  readonly meta: SeededSessionMeta
  readonly seed: readonly ReviewSeedEvent[]
  readonly agentOptions: object
  readonly setup: Setup
}

export async function startSeededAgent<Setup, Handle>(
  services: SeededAgentServices<Setup, Handle>,
  request: SeededAgentRequest<Setup>,
): Promise<Handle> {
  const { sessionId, meta, seed, agentOptions, setup } = request
  const data = await services.sessionData.create(
    sessionId,
    { ...meta, isSeeded: true },
    { seed, inheritedEventCount: seed.length },
  )
  return services.agents.createFromData(data, { mode: "create", agentOptions, setup })
}
