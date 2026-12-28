import type { Context } from "@deepseek-ai/cordis"
import type { ConnectorJson } from "@loutres/dsh-connectors/contract"
import type { BotChannelOutput } from "../../channel-contract"
import type { ConnectorAction, ConnectorActionView } from "../../shared/approvals"
import type { BotTable } from "../registry"
import { BotConnectorActionsRemoteService } from "../remote"
import type { WriteQueue } from "../storage/lifetime"
import type { BotOwnToolProvider } from "../target/surface"
import { canonicalJson } from "./action"
import { type ConnectorApprovals, createConnectorApprovals } from "./approvals"
import { type ConnectorBroker, type ConnectorBrokerDeps, createConnectorBroker } from "./broker"
import { createDeadlines } from "./deadlines"
import { type ConnectorLedger, createConnectorLedger } from "./ledger"
import { createPendingToolsProvider } from "./pending-tools"

export interface ApprovalWiringDeps {
  readonly ctx: Context
  readonly actions: BotTable<ConnectorAction>
  readonly queue: WriteQueue
  readonly connectorName: (connectorId: string) => string | undefined
  readonly peerTurn: ConnectorBrokerDeps["peerTurn"]
  readonly shield: ConnectorBrokerDeps["shield"]
  readonly notify: ConnectorBrokerDeps["notify"]
  readonly account: ConnectorBrokerDeps["account"]
  readonly callerKind: ConnectorBrokerDeps["callerKind"]
  readonly platform: ConnectorBrokerDeps["platform"]
  readonly newId: () => string
  readonly now: () => number
  readonly later: (ms: number, work: () => void) => () => void
  readonly deadlineLater: (ms: number, work: () => void) => () => void
  readonly maxTimerMs: number
  readonly retentionMs: number
  readonly warn: (message: string) => void
  readonly exists: (botId: string) => boolean
  readonly outlets: { publish(botId: string, output: BotChannelOutput): void }
}

export interface ApprovalWiring {
  readonly ledger: ConnectorLedger
  readonly broker: ConnectorBroker
  readonly actions: ConnectorApprovals
  readonly tools: BotOwnToolProvider
  recover(): Promise<void>
  prune(keep: (botId: string) => boolean): Promise<void>
  pendingActionId(botId: string, toolName: string, args: ConnectorJson): string | undefined
}

export function createApprovalWiring(deps: ApprovalWiringDeps): ApprovalWiring {
  const ledger = createConnectorLedger({
    actions: deps.actions,
    queue: deps.queue,
    warn: deps.warn,
  })
  const broker = createConnectorBroker({
    shield: deps.shield,
    ledger,
    deadlines: createDeadlines({
      later: deps.deadlineLater,
      now: deps.now,
      maxDelayMs: deps.maxTimerMs,
    }),
    notify: deps.notify,
    peerTurn: deps.peerTurn,
    account: deps.account,
    callerKind: deps.callerKind,
    platform: deps.platform,
    newId: deps.newId,
    now: deps.now,
    later: deps.later,
    retentionMs: deps.retentionMs,
    warn: deps.warn,
  })
  const actions = createConnectorApprovals({
    ledger,
    broker,
    connectorName: deps.connectorName,
    exists: deps.exists,
    now: deps.now,
  })
  const tools = createPendingToolsProvider({ broker, ledger })
  new BotConnectorActionsRemoteService(deps.ctx, actions)
  deps.ctx.effect(() => () => broker.dispose(), "bot-core: connector approvals")
  deps.ctx.effect(
    () =>
      actions.subscribe((action: ConnectorActionView) =>
        deps.outlets.publish(action.botId, { kind: "connector-action", action }),
      ),
    "bot-core: connector actions in channels",
  )
  return {
    ledger,
    broker,
    actions,
    tools,
    recover: () => broker.recover(),
    prune: (keep) => broker.prune(keep),
    pendingActionId(botId, toolName, args) {
      const key = canonicalJson(args)
      return ledger
        .list(botId)
        .filter(
          (action) =>
            action.status.state === "pending" &&
            `${action.connectorId}_${action.tool}` === toolName &&
            canonicalJson(action.args) === key,
        )
        .at(-1)?.id
    },
  }
}
