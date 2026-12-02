import type { SessionEventLike } from "../channels/feed"
import { authorshipOf, channelHeaderOf } from "../channels/header"
import { turnBoundaryOf } from "../channels/silence"
import { MAIN_MESSAGE_SOURCE, PEER_RELAY_SOURCE } from "../managed/messages"
import { NOTICE_SOURCES } from "../notices/delivery"
import { oneLine } from "../one-line"
import { type BotPrincipalVia, botPrincipalOf } from "../operator/principal"

export type TurnParty = "owner" | "other" | "peer" | "system"

export const MAINTENANCE_SOURCE = "bot-main"

export interface TurnInput {
  readonly content: readonly { readonly type: string; readonly text?: string }[]
  readonly source: {
    readonly kind: string
    readonly principal?: unknown
    readonly peerMessages?: unknown
    readonly rpcId?: unknown
    readonly summary?: unknown
    readonly senderSessionId?: unknown
  }
}

export type OutsiderNotice = "event" | "heartbeat" | "space" | "peer"

export type TurnOutsider =
  | { readonly kind: "channel"; readonly from: string }
  | { readonly kind: "notice"; readonly notice: OutsiderNotice; readonly summary?: string }
  | { readonly kind: "peer-relay" }
  | { readonly kind: "person"; readonly principal: string }

export type RelayLookup = (requestId: string) => readonly string[] | undefined

const SOURCE_PARTIES: ReadonlyMap<string, TurnParty> = new Map<string, TurnParty>([
  [NOTICE_SOURCES.event, "other"],
  [NOTICE_SOURCES.heartbeat, "other"],
  [NOTICE_SOURCES.space, "other"],
  [NOTICE_SOURCES.peer, "peer"],
  [NOTICE_SOURCES["peer-session"], "peer"],
  [PEER_RELAY_SOURCE, "peer"],
  [NOTICE_SOURCES["peer-status"], "system"],
  [NOTICE_SOURCES.session, "system"],
  [NOTICE_SOURCES.schedule, "system"],
  [NOTICE_SOURCES.connector, "system"],
  [NOTICE_SOURCES.file, "system"],
  [MAINTENANCE_SOURCE, "system"],
  [MAIN_MESSAGE_SOURCE, "system"],
])

const BOT_PARTIES: { readonly [Via in BotPrincipalVia]: TurnParty } = {
  main: "system",
  peer: "peer",
}

const RETRY_SOURCE = "retry"

const principalPartyOf = (principal: unknown): TurnParty => {
  const bot = botPrincipalOf(principal)
  return bot === undefined ? "other" : BOT_PARTIES[bot.via]
}

const OUTSIDER_NOTICES: ReadonlyMap<string, OutsiderNotice> = new Map<string, OutsiderNotice>([
  [NOTICE_SOURCES.event, "event"],
  [NOTICE_SOURCES.heartbeat, "heartbeat"],
  [NOTICE_SOURCES.space, "space"],
  [NOTICE_SOURCES.peer, "peer"],
  [NOTICE_SOURCES["peer-session"], "peer"],
])

const UNKNOWN_PRINCIPAL = "unknown"

function principalKindOf(principal: unknown): string {
  if (typeof principal !== "object" || principal === null) return UNKNOWN_PRINCIPAL
  const { kind } = principal as { readonly kind?: unknown }
  const named = typeof kind === "string" ? oneLine(kind) : ""
  return named === "" ? UNKNOWN_PRINCIPAL : named
}

function noticeOutsider(notice: OutsiderNotice, summary: unknown): TurnOutsider {
  const text = typeof summary === "string" ? oneLine(summary) : ""
  return text === "" ? { kind: "notice", notice } : { kind: "notice", notice, summary: text }
}

export function outsiderOf(input: TurnInput): TurnOutsider | undefined {
  const party = inputPartyOf(input)
  if (party !== "other" && party !== "peer") return undefined
  const { source } = input
  if (source.principal !== undefined) {
    return botPrincipalOf(source.principal) === undefined
      ? { kind: "person", principal: principalKindOf(source.principal) }
      : { kind: "peer-relay" }
  }
  if (source.kind === PEER_RELAY_SOURCE) return { kind: "peer-relay" }
  const notice = OUTSIDER_NOTICES.get(source.kind)
  if (notice !== undefined) return noticeOutsider(notice, source.summary)
  const first = input.content.find(
    (block) => block.type === "text" && typeof block.text === "string",
  )
  const from = first?.text === undefined ? undefined : channelHeaderOf(first.text)
  return from === undefined ? undefined : { kind: "channel", from }
}

export function inputPartyOf(input: TurnInput): TurnParty | undefined {
  const { source } = input
  if (source.kind === RETRY_SOURCE) {
    return source.principal === undefined ? undefined : principalPartyOf(source.principal)
  }
  if (source.kind !== "user") return SOURCE_PARTIES.get(source.kind)
  if (source.principal !== undefined) return principalPartyOf(source.principal)
  const first = input.content.find(
    (block) => block.type === "text" && typeof block.text === "string",
  )
  return first?.text === undefined || authorshipOf(first.text).owner ? "owner" : "other"
}

function listedPeerMessages(source: TurnInput["source"], relayOf: RelayLookup): unknown {
  if (source.principal === undefined) return source.peerMessages
  if (botPrincipalOf(source.principal)?.via !== "peer") return undefined
  return typeof source.rpcId === "string" ? relayOf(source.rpcId) : undefined
}

export function peerMessagesOf(input: TurnInput, relayOf: RelayLookup): readonly string[] {
  const peerMessages = listedPeerMessages(input.source, relayOf)
  if (!Array.isArray(peerMessages)) return []
  return peerMessages.filter((id): id is string => typeof id === "string" && id !== "")
}

export interface PartyTurn {
  readonly turn: number
  readonly open: boolean
  readonly carried: boolean
  readonly inputs: readonly TurnParty[]
  readonly peerMessages: readonly string[]
  readonly outsiders: readonly TurnOutsider[]
}

export function startedByOf(turn: PartyTurn): TurnParty | undefined {
  return turn.inputs[0]
}

export function tookIn(turn: PartyTurn, party: TurnParty): boolean {
  return turn.inputs.includes(party)
}

export function peerDerived(turn: PartyTurn | undefined): boolean {
  return turn === undefined || tookIn(turn, "peer")
}

const AGENT_SOURCES: ReadonlySet<string> = new Set(["subagent-settled", "agent-message"])

export const isDelegation = (source: Pick<TurnInput["source"], "kind" | "principal" | "rpcId">) =>
  source.kind === "user" && source.principal === undefined && source.rpcId === undefined

const senderOf = (source: TurnInput["source"]): string | undefined =>
  AGENT_SOURCES.has(source.kind) && typeof source.senderSessionId === "string"
    ? source.senderSessionId
    : undefined

export interface TurnParties {
  sessionEvent(sessionId: string, event: SessionEventLike): void
  current(sessionId: string): PartyTurn | undefined
  latest(sessionId: string): PartyTurn | undefined
  forget(sessionId: string): void
}

interface TurnTrace {
  readonly inputs: readonly TurnParty[]
  readonly peerMessages: readonly string[]
  readonly outsiders: readonly TurnOutsider[]
}

interface TurnDraft {
  readonly turn: number
  open: boolean
  readonly inputs: TurnParty[]
  readonly peerMessages: string[]
  readonly outsiders: TurnOutsider[]
  readonly carried: TurnTrace | undefined
}

const carries = (draft: TurnDraft): boolean =>
  draft.inputs.length === 0 && draft.carried !== undefined

const traceOf = (draft: TurnDraft): TurnTrace =>
  carries(draft) && draft.carried !== undefined ? draft.carried : draft

const frozen = (draft: TurnDraft): PartyTurn => {
  const trace = traceOf(draft)
  return {
    turn: draft.turn,
    open: draft.open,
    carried: carries(draft),
    inputs: [...trace.inputs],
    peerMessages: [...trace.peerMessages],
    outsiders: [...trace.outsiders],
  }
}

const addPeerMessages = (draft: TurnDraft, ids: readonly string[]) => {
  for (const id of ids) {
    if (!draft.peerMessages.includes(id)) draft.peerMessages.push(id)
  }
}

const takeIn = (draft: TurnDraft, trace: TurnTrace) => {
  draft.inputs.push(...trace.inputs)
  addPeerMessages(draft, trace.peerMessages)
  draft.outsiders.push(...trace.outsiders)
}

export interface TurnPartiesDeps {
  tracked(sessionId: string): boolean
  relayOf: RelayLookup
  parentOf(sessionId: string): string | undefined
}

export function createTurnParties(deps: TurnPartiesDeps): TurnParties {
  const turns = new Map<string, TurnDraft>()
  const traceIn = (sessionId: string): TurnTrace | undefined => {
    const draft = turns.get(sessionId)
    return draft === undefined ? undefined : traceOf(draft)
  }
  const passedFrom = (sessionId: string, source: TurnInput["source"]): string | undefined => {
    const sender = senderOf(source)
    if (sender !== undefined) return sender
    const parent = deps.parentOf(sessionId)
    return parent !== undefined && isDelegation(source) ? parent : undefined
  }
  return {
    sessionEvent(sessionId, event) {
      const boundary = turnBoundaryOf(event)
      if (boundary !== undefined) {
        if (boundary.edge === "start") {
          if (deps.tracked(sessionId)) {
            turns.set(sessionId, {
              turn: boundary.turn,
              open: true,
              inputs: [],
              peerMessages: [],
              outsiders: [],
              carried: traceIn(sessionId),
            })
          } else {
            turns.delete(sessionId)
          }
        } else {
          const turn = turns.get(sessionId)
          if (turn?.turn === boundary.turn) turn.open = false
        }
        return
      }
      if (event.type !== "user/message") return
      const turn = turns.get(sessionId)
      if (turn === undefined || !turn.open) return
      const input = event.data as TurnInput
      const from = passedFrom(sessionId, input.source)
      if (from !== undefined) {
        const trace = traceIn(from)
        if (trace !== undefined) takeIn(turn, trace)
        return
      }
      const party = inputPartyOf(input)
      if (party === undefined) return
      turn.inputs.push(party)
      const outsider = outsiderOf(input)
      if (outsider !== undefined) turn.outsiders.push(outsider)
      if (party === "peer") addPeerMessages(turn, peerMessagesOf(input, deps.relayOf))
    },
    current(sessionId) {
      const turn = turns.get(sessionId)
      return turn?.open === true ? frozen(turn) : undefined
    },
    latest(sessionId) {
      const turn = turns.get(sessionId)
      return turn === undefined ? undefined : frozen(turn)
    },
    forget(sessionId) {
      turns.delete(sessionId)
    },
  }
}
