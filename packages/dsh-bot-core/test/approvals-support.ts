import type {
  ConnectorReadiness,
  TargetKindHandle,
  TargetRef,
} from "@loutres/dsh-connectors/contract"
import { createConnectorBroker, type PeerTurnMark } from "../src/host/approvals/broker"
import { createDeadlines } from "../src/host/approvals/deadlines"
import { type ConnectorLedger, createConnectorLedger } from "../src/host/approvals/ledger"
import type { ConnectorNotice } from "../src/host/approvals/texts"
import type { ConnectorAction } from "../src/shared/approvals"
import type { BotSessionKind } from "../src/shared/sessions"
import { memoryTable } from "./channels-support"
import { writeQueue } from "./support/storage"

export function manualClock(start = 1_000_000) {
  let now = start
  let next = 0
  const timers = new Map<number, { at: number; work: () => void }>()
  return {
    now: () => now,
    later(ms: number, work: () => void) {
      const id = next++
      timers.set(id, { at: now + ms, work })
      return () => {
        timers.delete(id)
      }
    },
    async advance(ms: number) {
      await settle()
      const target = now + ms
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0]
        if (due === undefined) break
        timers.delete(due[0])
        now = Math.max(now, due[1].at)
        due[1].work()
        await settle()
      }
      now = target
      await settle()
    },
    pending: () => timers.size,
  }
}

export async function settle(rounds = 20) {
  for (let i = 0; i < rounds; i += 1) await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
}

export function brokerSetup(
  options: {
    actions?: Map<string, ConnectorAction>
    ledger?: ConnectorLedger
    platform?: {
      handle?: () => TargetKindHandle
      readiness?: {
        readiness(target: TargetRef, entryId: string): ConnectorReadiness
        subscribe(listener: (target: TargetRef, entryId: string) => void): () => void
      }
      account?: (connectionId: string) => string
      callerKind?: (botId: string, sessionId: string) => BotSessionKind | undefined
    }
  } = {},
) {
  const clock = manualClock()
  const bots = new Set(["b1", "b2", "gone"])
  const log: string[] = []
  const notices: { botId: string; notice: ConnectorNotice }[] = []
  const actions = memoryTable<ConnectorAction>()
  for (const [id, action] of options.actions ?? []) actions.rows.set(id, action)
  const ledger =
    options.ledger ??
    createConnectorLedger({
      queue: writeQueue(),
      actions,
      warn: (message) => log.push(`warn ${message}`),
    })
  let ids = 0
  const peerTurns = new Map<string, PeerTurnMark>()
  const platform = options.platform ?? {}
  const platformReadiness = platform.readiness ?? {
    readiness: (): ConnectorReadiness => ({ state: "ready", since: 0 }),
    subscribe: () => () => {},
  }
  const broker = createConnectorBroker({
    peerTurn: (sessionId) => peerTurns.get(sessionId),
    shield: async (_botId, _tool, value) => value,
    ledger,
    deadlines: createDeadlines({ later: clock.later, now: clock.now, maxDelayMs: 2_000 }),
    async notify(botId, notice) {
      notices.push({ botId, notice })
    },
    newId: () => `act-${++ids}`,
    now: clock.now,
    later: clock.later,
    retentionMs: 60_000,
    warn: (message) => log.push(`warn ${message}`),
    account: platform.account ?? ((connectionId) => connectionId),
    callerKind: platform.callerKind ?? (() => "main"),
    platform: {
      handle:
        platform.handle ??
        (() => ({
          changed() {},
          async removed() {},
          surface() {
            throw new Error("this test uses no target surface")
          },
          async runApproved() {
            return { kind: "refused" as const, reason: "not asked" }
          },
          async withdraw() {},
          dispose() {},
        })),
      readiness: platformReadiness,
    },
  })
  return {
    peerTurns,
    clock,
    log,
    notices,
    ledger,
    broker,
    bots,
    platform: options.platform,
  }
}
