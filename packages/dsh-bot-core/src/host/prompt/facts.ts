import type {
  BotManagementFacts,
  BotPeerFact,
  BotPeerFacts,
  BotPeerMachine,
  BotPromptChannel,
  BotPromptFacts,
  BotStatusChannel,
  BotStatusConnector,
  BotToolOffer,
} from "../../internal"
import type { BotConnectorView } from "../../shared/connectors"
import { offersFeedback } from "../../shared/feedback"
import type { BotWebStatus } from "../../shared/web"
import type { PeerBot, PeerMembership } from "../peers/groups"
import { mainOnlyTools } from "./main-tools"
import { type KindAgent, type SessionKindDeps, sessionKindOf } from "./session-kind"

export interface PromptPeerDeps {
  membership(botId: string): PeerMembership | undefined
  bot(botId: string): PeerBot
  machine(botId: string): BotPeerMachine
  pausedUntil(botId: string, peerId: string): number | undefined
  timezone(botId: string): string
}

export interface PromptFactsDeps<A extends KindAgent> {
  sealed(botId: string, token: string): boolean
  agent(agentId: string): A | undefined
  botOf(agent: A): string | undefined
  kind: SessionKindDeps
  management(botId: string, sessionId: string): BotManagementFacts | undefined
  botName(botId: string): string | undefined
  language(botId: string): string | undefined
  channels(): readonly BotPromptChannel[]
  channelStatus(botId: string): readonly BotStatusChannel[]
  connectors(botId: string): readonly BotConnectorView[]
  web(): BotWebStatus
  logins(botId: string): boolean
  feedback(botId: string): boolean
  toolOffers(botId: string): readonly BotToolOffer[]
  peers: PromptPeerDeps
}

function connectorOf(view: BotConnectorView): BotStatusConnector {
  const accounts = (view.accounts ?? [])
    .filter((account) => account.status === "active" && account.granted)
    .map((account) => account.email ?? account.label)
  return { name: view.connector.name, readiness: view.readiness, accounts }
}

export function peerFactsOf(deps: PromptPeerDeps, botId: string): BotPeerFacts | undefined {
  const membership = deps.membership(botId)
  if (membership === undefined) return undefined
  const peers = membership.peers.flatMap(({ botId: peerId, member }): BotPeerFact[] => {
    const bot = deps.bot(peerId)
    if (bot.state !== "listed") return []
    const pausedUntil = deps.pausedUntil(botId, peerId)
    return [
      {
        botId: peerId,
        name: bot.name,
        role: member.role,
        machine: deps.machine(peerId),
        ...(pausedUntil === undefined ? {} : { pausedUntil }),
      },
    ]
  })
  const { group, member } = membership
  return {
    group: group.name,
    purpose: group.purpose,
    role: member.role,
    ...(group.paused === undefined ? {} : { paused: group.paused.reason }),
    peers,
    timezone: deps.timezone(botId),
  }
}

export function createPromptFacts<A extends KindAgent>(deps: PromptFactsDeps<A>) {
  return (botId: string, token: string, agentId: string): BotPromptFacts => {
    if (!deps.sealed(botId, token)) {
      throw new Error(
        `bot-core: this preset revision of bot "${botId}" was not registered by this bot-core`,
      )
    }
    const agent = deps.agent(agentId)
    if (agent === undefined || deps.botOf(agent) !== botId) {
      throw new Error(`bot-core: Agent "${agentId}" does not run a session of bot "${botId}"`)
    }
    const botName = deps.botName(botId)
    if (botName === undefined) throw new Error(`bot-core: bot "${botId}" does not exist`)
    const session = sessionKindOf(deps.kind, botId, agent)
    const management =
      session === "main" || session === "subagent" || session === "curator"
        ? undefined
        : deps.management(botId, agent.id)
    const peers = peerFactsOf(deps.peers, botId)
    const language = deps.language(botId)
    return {
      botName,
      ...(language === undefined ? {} : { language }),
      session,
      mainTools: mainOnlyTools(deps.toolOffers(botId), session),
      ...(management === undefined ? {} : { management }),
      ...(peers === undefined ? {} : { peers }),
      channels: deps.channels(),
      logins: deps.logins(botId),
      feedback: offersFeedback(deps.feedback(botId), session),
      status: {
        channels: deps.channelStatus(botId),
        connectors: deps
          .connectors(botId)
          .filter((view) => view.enabled)
          .map(connectorOf),
        web: deps.web(),
      },
    }
  }
}
