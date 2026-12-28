import type { LoggedEvent } from "../../src/host/conversations/history"
import { createInteractionBoard } from "../../src/host/interactions/board"
import { createOwnerApprovals } from "../../src/host/interactions/owner-approval"
import { createWorkspaceGate, WORKSPACE_APPROVAL_SUBJECT } from "../../src/host/managed/approval"
import { createApprovedTurns } from "../../src/host/managed/approved-turns"
import type { ManagedSessionRecord, RelayRecord } from "../../src/host/managed/domain"
import { createFastMode, type FastMode } from "../../src/host/managed/fast-mode"
import type { ObservedPressure } from "../../src/host/managed/observed"
import { createSessionSources } from "../../src/host/managed/reading"
import { createManagedSessions } from "../../src/host/managed/sessions"
import { createManagedStore } from "../../src/host/managed/store"
import type {
  OperatorCommandOutcome,
  OperatorGoalOutcome,
  OperatorInterrupt,
  OperatorMessage,
  OperatorSubagentMessage,
} from "../../src/host/operator/contract"
import type { SessionOps } from "../../src/host/operator/session-ops"
import type { TranscriptMessage } from "../../src/host/spoken-messages"
import type { PartyTurn } from "../../src/host/turns/parties"
import type { BotApprovalAction, BotApprovalInteraction } from "../../src/shared/interactions"
import { writeQueue } from "./storage"

export function memoryTable<V>() {
  const map = new Map<string, V>()
  return {
    map,
    get: (key: string) => map.get(key),
    entries: () => map.entries(),
    put: async (key: string, value: V) => {
      map.set(key, value)
    },
    delete: async (key: string) => map.delete(key),
  }
}

export function fakeSources(transcripts: ReadonlyMap<string, readonly TranscriptMessage[]>) {
  const logs = new Map<string, LoggedEvent[]>()
  const inherited = new Map<string, number>()
  const projections = new Map<string, unknown>()
  const pressures = new Map<string, ObservedPressure>()
  const found: string[] = []
  const unreadable = new Set<string>()
  const clock = { now: 0, running: new Set<string>() }
  const sources = createSessionSources({
    messages: async (sessionId) => transcripts.get(sessionId) ?? [],
    log: async (sessionId) => ({
      inheritedEventCount: inherited.get(sessionId) ?? 0,
      events: logs.get(sessionId) ?? [],
    }),
    async projections(sessionId) {
      const values = projections.get(sessionId)
      if (values === undefined) throw new Error(`no session "${sessionId}"`)
      return values
    },
    async pressure(sessionId) {
      if (unreadable.has(sessionId)) throw new Error(`no session "${sessionId}"`)
      return pressures.get(sessionId)
    },
    found: (rootId, sessionIds) => found.push(`${rootId}: ${sessionIds.join(",")}`),
    now: () => clock.now,
    running: (sessionId) => clock.running.has(sessionId),
  })
  return { sources, logs, inherited, projections, pressures, found, unreadable, clock }
}

export function world() {
  const table = memoryTable<ManagedSessionRecord>()
  const relays = memoryTable<RelayRecord>()
  const ended: string[] = []
  const withdrawn: string[] = []
  let now = 10
  const owners: Record<string, string> = {
    m: "a",
    m0: "a",
    s1: "a",
    s2: "a",
    s3: "a",
    run: "a",
    old: "a",
    t1: "b",
  }
  const members: Record<string, string> = { ws1: "w1", ws2: "w1", ws3: "w2" }
  const grants = new Set(["a/w1"])
  const sessions = createManagedSessions({
    store: createManagedStore({ queue: writeQueue(), managedSessions: table, relays }),
    botOfSession: (sessionId) => owners[sessionId],
    workspaceOfSession: (sessionId) => members[sessionId],
    granted: (botId, workspaceId) => grants.has(`${botId}/${workspaceId}`),
    mainOf: (botId) => (botId === "a" ? "m" : undefined),
    pastMain: (sessionId) => sessionId === "m0",
    isScheduleRun: (sessionId) => sessionId === "run",
    archived: (sessionId) => sessionId === "old",
    ended: async (session, by) => {
      ended.push(`${session.sessionId} ${by}`)
    },
    withdrawNotices: async (sessionId) => {
      withdrawn.push(sessionId)
    },
    now: () => (now += 1),
  })
  return { table, relays, sessions, ended, withdrawn, grants, owners, members }
}

export interface OperatorCall {
  readonly method: string
  readonly request: unknown
}

export interface FakeOperatorOptions {
  fail?: Error
  forked?: string
  goal?: OperatorGoalOutcome
  command?: OperatorCommandOutcome
  during?: (method: string, request: unknown) => void
}

export function fakeOperator(options: FakeOperatorOptions = {}) {
  const calls: OperatorCall[] = []
  const sent: OperatorMessage[] = []
  const subagentMessages: OperatorSubagentMessage[] = []
  const interrupted: OperatorInterrupt[] = []
  const record = async (method: string, request: unknown) => {
    calls.push({ method, request })
    options.during?.(method, request)
    if (options.fail !== undefined) throw options.fail
  }
  const operator: SessionOps = {
    async prompt(message) {
      sent.push(message)
    },
    async promptSubagent(message) {
      subagentMessages.push(message)
    },
    async interruptSubagent(request) {
      interrupted.push(request)
    },
    continueTurn: (request) => record("continueTurn", request),
    updateQueue: (request) => record("updateQueue", request),
    archive: (request) => record("archive", request),
    unarchive: (request) => record("unarchive", request),
    rename: (request) => record("rename", request),
    async fork(request) {
      await record("fork", request)
      if (options.forked === undefined) throw new Error("no fork was prepared")
      return options.forked
    },
    async goal(request) {
      await record("goal", request)
      if (options.goal === undefined) throw new Error("no goal outcome was prepared")
      return options.goal
    },
    async command(request) {
      await record("command", request)
      if (options.command === undefined) throw new Error("no command outcome was prepared")
      return options.command
    },
  }
  return { operator, calls, sent, subagentMessages, interrupted, options }
}

const OWNER_TURN: PartyTurn = {
  turn: 1,
  open: true,
  carried: false,
  inputs: ["owner"],
  peerMessages: [],
  outsiders: [],
}

const OUTSIDER_TURN: PartyTurn = {
  turn: 1,
  open: true,
  carried: false,
  inputs: ["owner", "other"],
  peerMessages: [],
  outsiders: [{ kind: "channel", from: "Discord · DM · Bob (@bob)" }],
}

export function workspaceGate() {
  let turn: PartyTurn | undefined = OWNER_TURN
  const over = workspaceGateOver(() => turn)
  return {
    ...over,
    outsiders: () => {
      turn = OUTSIDER_TURN
    },
    unseen: () => {
      turn = undefined
    },
  }
}

export function fakeFastMode(): FastMode {
  return createFastMode({
    allowed: () => false,
    defaultModel: () => ({ provider: "p", model: "m" }),
    backend: () => undefined,
    backends: () => [],
  })
}

export function workspaceGateOver(turnOf: (mainSessionId: string) => PartyTurn | undefined) {
  const opened: BotApprovalInteraction[] = []
  let next = 0
  const board = createInteractionBoard({
    newId: () => `g${++next}`,
    publish: () => {},
    answered: () => {},
    opened: (_place, interaction) => {
      if (interaction.kind === "approval") opened.push(interaction)
    },
  })
  const approved = createApprovedTurns()
  const gate = createWorkspaceGate({
    turn: turnOf,
    approvals: createOwnerApprovals({
      board,
      channelName: () => undefined,
      kind: {
        subject: WORKSPACE_APPROVAL_SUBJECT,
        allowLabel: { en: "Allow once" },
        ownerOnly: "owner only",
        allowTurn: true,
      },
    }),
    approved,
    botName: () => "Aria",
    workspaceTitle: () => "Site",
  })
  return {
    gate,
    opened,
    approved,
    async answer(action: BotApprovalAction) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      const card = opened.at(-1)
      if (card === undefined) throw new Error("no approval was asked")
      return board.answer(
        { kind: "main", botId: "a" },
        card.id,
        { kind: "approval", action },
        {
          via: "web",
        },
      )
    },
  }
}
