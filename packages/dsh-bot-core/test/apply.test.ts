import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Writable } from "node:stream"
import { fileURLToPath } from "node:url"
import { Context, type Fiber, Service } from "@deepseek-ai/cordis"
import dshManifest from "@deepseek-ai/dsh-agent/package.json" with { type: "json" }
import type { SubprocessSpawnSpec } from "@deepseek-ai/dsh-subprocess"
import type { ToolDefinition } from "@deepseek-ai/dsh-tools"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import manifest from "../package.json"
import { type BotEnvironment, botOf, type EnsureOptions } from "../src/contract"
import type { BotRecord, BotSessionRecord } from "../src/host/domain"
import type { EnvironmentHostPanel } from "../src/host/environment-host/panel"
import type { EnvironmentPanel } from "../src/host/environment-spec/panel"
import type { FeedbackPanel } from "../src/host/feedback/panel"
import { DEFAULT_FILES_LIMITS } from "../src/host/files"
import type { InteractionPanel } from "../src/host/interactions/panel"
import type { MainPanel } from "../src/host/mains/panel"
import type { NotesPanel } from "../src/host/notes/panel"
import type { OnboardingPanel } from "../src/host/onboarding/panel"
import { releaseSourceOf } from "../src/host/onboarding/source"
import type { BotsBackend } from "../src/host/remote"
import { HOST_REMOTE_CONTRIBUTION, type HostRemoteContribution } from "../src/host/remote-contract"
import type { SkillPanel } from "../src/host/skills/panel"
import type { WorkspaceConnectorPanel } from "../src/host/workspace-connectors/panel"
import { writeFileArgv } from "../src/host/workspace-connectors/write"
import * as core from "../src/index"
import {
  ATTACH_ENVIRONMENT_SERVICES,
  ATTACH_TOOL_VIEW,
  type AttachEnvironmentServices,
  type AttachToolView,
  type BotToolView,
  CALL_FEEDBACK_TOOL,
  CALL_SCHEDULE_TOOL,
  CALL_SESSION_TOOL,
  CALL_SETTINGS_TOOL,
  type CallFeedbackTool,
  type CallScheduleTool,
  type CallSessionTool,
  type CallSettingsTool,
  SCHEDULE_TOOL_AVAILABLE,
  type ScheduleToolAvailable,
  SESSION_TOOLS_AVAILABLE,
  type SessionToolsAvailable,
  WATCH_TOOL_AVAILABILITY,
  type WatchToolAvailability,
} from "../src/internal"
import {
  type BotEnvironmentAllowance,
  type BotEnvironmentCapacity,
  type BotEnvironmentNotice,
  type BotEnvironmentSpec,
  DEFAULT_BOT_ENVIRONMENT_SPEC,
} from "../src/shared/environment"
import type { BotFilesApi } from "../src/shared/files-api"
import { TEST_ALLOWANCE, TEST_CAPACITY } from "./support/environment"
import { memoryNotesFs } from "./support/notes-fs"
import {
  connection,
  deskConnector,
  type WikiCall,
  wikiConnector,
} from "./support/workspace-connectors"

const remotes = vi.hoisted(() => [] as BotsBackend[])
const fileRemotes = vi.hoisted(() => [] as BotFilesApi[])
const mainPanels = vi.hoisted(() => [] as MainPanel[])
const environmentPanels = vi.hoisted(() => [] as EnvironmentPanel[])
const onboardingPanels = vi.hoisted(() => [] as OnboardingPanel[])
const environmentHostPanels = vi.hoisted(() => [] as EnvironmentHostPanel[])
const skillPanels = vi.hoisted(() => [] as SkillPanel[])
const notesPanels = vi.hoisted(() => [] as NotesPanel[])
const feedbackPanels = vi.hoisted(() => [] as FeedbackPanel[])
const workspaceConnectorPanels = vi.hoisted(() => [] as WorkspaceConnectorPanel[])
const channelRemotes = vi.hoisted(() => [] as unknown[])
const starters = vi.hoisted(() => [] as ((botId: string) => Promise<{ sessionId: string }>)[])
const interactionPanels = vi.hoisted(() => [] as InteractionPanel[])
const followups = vi.hoisted(() => [] as { sessionId: string; text: string; summary: string }[])
vi.mock("../src/host/remote", () => ({
  BotsRemoteService: class {
    constructor(_ctx: unknown, backend: BotsBackend) {
      remotes.push(backend)
      starters.push(backend.createSession)
    }
  },
  BotFilesRemoteService: class {
    constructor(_ctx: unknown, files: BotFilesApi) {
      fileRemotes.push(files)
    }
  },
  BotInteractionsRemoteService: class {
    constructor(_ctx: unknown, panel: InteractionPanel) {
      interactionPanels.push(panel)
    }
  },
  BotConnectorsRemoteService: class {},
  BotConnectorActionsRemoteService: class {},
  BotConnectionsRemoteService: class {},
  BotMcpServersRemoteService: class {},
  BotConnectorStreamsRemoteService: class {},
  BotWebRemoteService: class {},
  BotManagedSessionsRemoteService: class {},
  BotWorkspacesRemoteService: class {},
  BotVaultsRemoteService: class {},
  BotGroupsRemoteService: class {},
  BotSendersRemoteService: class {},
  BotMainViewRemoteService: class {},
  BotMainInputRemoteService: class {},
  BotMainsRemoteService: class {
    constructor(_ctx: unknown, panel: MainPanel) {
      mainPanels.push(panel)
    }
  },
  BotSettingsRemoteService: class {},
  BotHeartbeatRemoteService: class {},
  BotSpacesRemoteService: class {},
  BotFeedbackRemoteService: class {
    constructor(_ctx: unknown, panel: FeedbackPanel) {
      feedbackPanels.push(panel)
    }
  },
  WorkspaceConnectorsRemoteService: class {
    constructor(_ctx: unknown, panel: WorkspaceConnectorPanel) {
      workspaceConnectorPanels.push(panel)
    }
  },
  BotChannelsRemoteService: class {
    constructor(_ctx: unknown, panels: unknown) {
      channelRemotes.push(panels)
    }
  },
  BotSkillsRemoteService: class {
    constructor(_ctx: unknown, panel: SkillPanel) {
      skillPanels.push(panel)
    }
  },
  BotNotesRemoteService: class {
    constructor(_ctx: unknown, panel: NotesPanel) {
      notesPanels.push(panel)
    }
  },
  BotEnvironmentRemoteService: class {
    constructor(_ctx: unknown, panel: EnvironmentPanel) {
      environmentPanels.push(panel)
    }
  },
  BotEnvironmentHostRemoteService: class {
    constructor(_ctx: unknown, panel: EnvironmentHostPanel) {
      environmentHostPanels.push(panel)
    }
  },
  BotOnboardingRemoteService: class {
    constructor(_ctx: unknown, panel: OnboardingPanel) {
      onboardingPanels.push(panel)
    }
  },
}))

function fake(name: string, body: object) {
  return class extends Service {
    constructor(ctx: Context) {
      super(ctx, name)
      Object.assign(this, body)
    }
  }
}

interface FakeAgent {
  id: string
  status: "idle" | "running"
  inbox: { nextTurn: unknown[]; nextStep: unknown[] }
  ctx: {
    tools: {
      restrict(filter: { deny: readonly string[] }): () => void
      guard(guard: (execution: { name: string }) => string | undefined): () => void
    }
    fiber: { inactive?: boolean; assertActive(): void }
  }
  session: {
    header: {
      cwd?: string
      parentSession?: string
      agentPreset?: string
      origin?: string
      isSeeded?: boolean
    }
    events: { type: string; data: unknown }[]
    append(type: string, data: unknown): void
    ownEvents(): { type: string; data: unknown }[]
    requestHeader(): { config: { provider: string; model: string } } | undefined
  }
  injected: unknown[]
  inject(message: unknown): void
  followed: { content: { text: string }[]; source: { kind: string } }[]
  followup(message: { content: { text: string }[]; source: { kind: string } }): void
  model: {
    current(): { provider: string; model: string; reasoningEffort?: string } | undefined
    select(selection: { provider: string; model: string; reasoningEffort?: string }): void
  }
  preset: string | undefined
  presetTools: string[]
  own: string[]
  masks: Set<readonly string[]>
  guards: Set<(execution: { name: string; definition?: object }) => string | undefined>
}

interface HostToolDefinition {
  readonly name: string
  execute(args: unknown, exec: unknown): Promise<{ text: string }>
}

interface IncludedTools {
  get(name: string, scope?: object): ToolDefinition | undefined
  getAll(scope?: object): readonly ToolDefinition[]
}

const definitions = new Map<string, { name: string; description: string; execute(): unknown }>()
const definition = (scope: string, name: string) => {
  const key = `${scope}:${name}`
  let value = definitions.get(key)
  if (value === undefined) {
    value = { name, description: name, execute: () => null }
    definitions.set(key, value)
  }
  return value
}

const lastEvent = (session: FakeAgent["session"], type: string) =>
  session.events.filter((event) => event.type === type).at(-1)?.data

const directoryChanges = (agent: FakeAgent) =>
  agent.session.events.filter((event) => event.type === "workspace-root/change")

function gate() {
  let release: () => void = () => {}
  let reach: () => void = () => {}
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  const reached = new Promise<void>((resolve) => {
    reach = resolve
  })
  return { released, release, reached, reach }
}

function domainError(code: "already-open" | "closed", name: string) {
  return Object.assign(
    new Error(`domain '${name}' is ${code === "closed" ? "closed" : "already open"}`),
    {
      name: "DomainError",
      code,
    },
  )
}

function storageFake(mapOf: (domain: string, table: string) => Map<string, unknown>) {
  const log: string[] = []
  const reserved = new Set<string>()
  const writeHolds = new Map<string, ReturnType<typeof gate>>()
  const closeHolds = new Map<string, ReturnType<typeof gate>>()
  const open = (name: string) => {
    if (reserved.has(name)) {
      log.push(`already-open ${name}`)
      throw domainError("already-open", name)
    }
    reserved.add(name)
    log.push(`open ${name}`)
    let disposing = false
    let closed = false
    let chain: Promise<void> = Promise.resolve()
    let closing: Promise<void> | undefined
    const enqueue = <T>(job: () => Promise<T>): Promise<T> => {
      if (disposing) return Promise.reject(domainError("closed", name))
      const result = chain.then(job)
      chain = result.then(
        () => {},
        () => {},
      )
      return result
    }
    const readable = () => {
      if (closed) throw domainError("closed", name)
    }
    const held = async (table: string) => {
      const hold = writeHolds.get(`${name}:${table}`)
      if (hold === undefined) return
      writeHolds.delete(`${name}:${table}`)
      hold.reach()
      await hold.released
    }
    return {
      table: (table: string) => {
        const map = mapOf(name, table)
        return {
          get: (key: string) => {
            readable()
            return map.get(key)
          },
          entries: () => {
            readable()
            return map.entries()
          },
          put: (key: string, value: unknown) =>
            enqueue(async () => {
              await held(table)
              map.set(key, value)
            }),
          delete: (key: string) =>
            enqueue(async () => {
              await held(table)
              return map.delete(key)
            }),
        }
      },
      close: () => {
        closing ??= (async () => {
          disposing = true
          await chain
          await closeHolds.get(name)?.released
          closeHolds.delete(name)
          closed = true
          reserved.delete(name)
          log.push(`closed ${name}`)
        })()
        return closing
      },
    }
  }
  return {
    open,
    log,
    reserved: () => [...reserved],
    holdWrite(domain: string, table: string) {
      const hold = gate()
      writeHolds.set(`${domain}:${table}`, hold)
      return hold
    },
    holdClose(domain: string) {
      const hold = gate()
      closeHolds.set(domain, hold)
      return hold
    },
  }
}

interface FakeAccessPolicy {
  bindings(principal: unknown): readonly {
    role: { actions: readonly string[] }
    resource: { kind: string; id: string }
  }[]
}

function host(rows: Map<string, BotRecord>, root: Context) {
  const log: string[] = []
  const memberships = new Map<string, BotSessionRecord>()
  const otherTables = new Map<string, Map<string, unknown>>()
  const otherTable = (domain: string, name: string) => {
    const key = `${domain}:${name}`
    let map = otherTables.get(key)
    if (map === undefined) {
      map = new Map()
      otherTables.set(key, map)
    }
    return map
  }
  const storage = storageFake((domain, name) =>
    domain !== "dsh_bots" ? otherTable(domain, name) : name === "sessions" ? memberships : rows,
  )
  const vmDirs = new Set(["/home/bot/workspace", "/home/bot/workspace/sub"])
  const vmFs = {
    resolve: async (path: string, options?: { cwd?: string }) =>
      path.startsWith("/") ? path : `${options?.cwd ?? "/"}/${path}`.replace(/\/\.$/, ""),
    stat: async (target: string) => (vmDirs.has(target) ? { type: "directory" } : undefined),
    processPath: (target: string) => target,
  }
  const presets = new Map<string, { id: string; plugins: { id: string }[] }>()
  const typertContributions = new Set<HostRemoteContribution>()
  const globals = ["working_directory", "team_task"]
  const profileDefault = { provider: "p", model: "m" }
  const live = new Map<string, FakeAgent>()
  const approvalRequests: {
    agent?: unknown
    toolName: string
    callId?: string
    reason?: string
    displayReason?: unknown
    signal?: unknown
  }[] = []
  let approvalOutcome = "allowed-once"
  const workspaces = new Map<string, string[]>()
  const dshWorkspaces: { id: string; title: string; path: string; sessionIds: string[] }[] = []
  const included = new Set<IncludedTools>()
  const registeredTools = () =>
    [...included].flatMap(
      (registry) => registry.getAll() as unknown as readonly HostToolDefinition[],
    )
  const hostTools = {
    get: (name: string) => registeredTools().find((tool) => tool.name === name),
    has: (name: string) => registeredTools().some((tool) => tool.name === name),
    keys: () => registeredTools().map((tool) => tool.name),
  }
  const offered = (name: string, agentId: string) => {
    const agent = live.get(agentId)
    return (
      agent !== undefined &&
      [...included].some((registry) => registry.get(name, agent) !== undefined)
    )
  }
  let releaseDelay = 0
  const visibleEntries = (agent: FakeAgent) => {
    const hidden = new Set([...agent.masks].flat())
    const inherited = new Map(globals.map((name) => [name, definition("global", name)]))
    for (const name of agent.presetTools) inherited.set(name, definition(agent.preset ?? "", name))
    return [
      ...[...inherited].filter(([name]) => !hidden.has(name)).map(([, value]) => value),
      ...agent.own.map((name) => definition(agent.id, name)),
    ]
  }
  const visible = (agent: FakeAgent) => visibleEntries(agent).map((entry) => entry.name)
  const toolView: BotToolView = {
    owns: (agent) => (agent as FakeAgent).preset?.startsWith("bot-") === true,
    visible: (agent) => visibleEntries(agent as FakeAgent) as unknown as ToolDefinition[],
    shared: () => [],
  }
  const agent = (
    id: string,
    preset: string | undefined,
    headerPreset: string | undefined,
    presetTools = ["read", "bash"],
    header: { cwd?: string; parentSession?: string; origin?: string; isSeeded?: boolean } = {},
  ): FakeAgent => {
    const events: { type: string; data: unknown }[] = []
    const created: FakeAgent = {
      id,
      status: "idle",
      inbox: { nextTurn: [], nextStep: [] },
      preset,
      presetTools,
      own: [],
      masks: new Set(),
      guards: new Set(),
      session: {
        header: {
          cwd: headerPreset?.startsWith("bot-") === true ? "/home/bot/workspace" : "/home/me",
          ...(headerPreset === undefined ? {} : { agentPreset: headerPreset }),
          ...header,
        },
        events,
        append: (type, data) => {
          events.push({ type, data })
        },
        ownEvents: () => events,
        requestHeader: () => {
          const selection = lastEvent(created.session, "model/selection") as
            | { provider: string; model: string }
            | undefined
          return selection === undefined ? undefined : { config: selection }
        },
      },
      injected: [],
      inject: (message) => {
        created.injected.push(message)
      },
      followed: [],
      followup: (message) => {
        created.followed.push(message)
      },
      model: {
        current: () =>
          lastEvent(created.session, "model/selection") as
            | { provider: string; model: string; reasoningEffort?: string }
            | undefined,
        select: (selection) => {
          created.session.append("model/selection", { ...selection })
        },
      },
      ctx: {
        fiber: {
          assertActive() {
            if (this.inactive === true) {
              throw Object.assign(new Error("inactive"), { code: "INACTIVE_EFFECT" })
            }
          },
        },
        tools: {
          guard: (guard) => {
            created.guards.add(guard)
            return () => created.guards.delete(guard)
          },
          restrict: ({ deny }) => {
            const known = new Set([...globals, ...created.presetTools])
            const unknown = deny.filter((name) => !known.has(name))
            if (unknown.length > 0)
              throw new Error(`tools.restrict() names unknown global tools ${unknown}`)
            const mask = [...deny]
            created.masks.add(mask)
            root.emit("tools/change" as never)
            return () => {
              created.masks.delete(mask)
              root.emit("tools/change" as never)
            }
          },
        },
      },
    }
    return created
  }
  const accessPolicies = new Map<string, FakeAccessPolicy>()
  const peers: { principal: unknown; disposed: boolean }[] = []
  const invocations: { action: string; principal: unknown; request: unknown }[] = []
  const access = { invalidated: 0 }
  const gatewayFork: { run?: (sessionId: string) => Promise<string> } = {}
  const services = {
    connection: {
      createPeer: (options: { principal: unknown; interactions: string }) => {
        const lifetime = new AbortController()
        const record = { principal: options.principal, disposed: false }
        peers.push(record)
        return {
          principal: options.principal,
          signal: lifetime.signal,
          dispose: async () => {
            record.disposed = true
            lifetime.abort()
          },
        }
      },
    },
    remoteAccess: {
      registerPolicy: (kind: string, policy: FakeAccessPolicy) => {
        accessPolicies.set(kind, policy)
        return () => accessPolicies.delete(kind)
      },
      invalidate: () => {
        access.invalidated += 1
      },
    },
    fileUploads: {
      uploadStream: async () => ({ receiptId: "receipt" }),
      uploadImageStream: async () => ({ receiptId: "receipt" }),
    },
    typertGateway: {
      invoke: async (request: {
        namespace: string
        method: string
        args: { request: { sessionId: string; requestId: string; content: unknown[] } }
        peer: { principal: { kind: string } }
      }) => {
        const action = `${request.namespace}/${request.method}`
        const { sessionId, requestId, content } = request.args.request
        invocations.push({
          action,
          principal: request.peer.principal,
          request: request.args.request,
        })
        const allowed = accessPolicies
          .get(request.peer.principal.kind)
          ?.bindings(request.peer.principal)
          .some(
            (binding) =>
              binding.role.actions.includes(action) &&
              binding.resource.kind === "session" &&
              binding.resource.id === sessionId,
          )
        if (allowed !== true) throw new Error(`remote access: ${action}: access denied`)
        const archived = services.workspaceRegistry.archivedSessionIds
        switch (action) {
          case "workspace/archiveSession":
            log.push(`archive ${sessionId}`)
            archived.push(sessionId)
            root.emit("workspace/session-archived" as never, { sessionId } as never)
            return { archivedSessionIds: [...archived] }
          case "session/fork": {
            if (gatewayFork.run === undefined) throw new Error("no fork is prepared")
            return { sessionId: await gatewayFork.run(sessionId) }
          }
          case "session/rename":
            log.push(`rename ${sessionId}`)
            return { title: "renamed", seq: 1 }
          case "workspace/unarchiveSession":
            log.push(`unarchive ${sessionId}`)
            root.emit("workspace/session-unarchiving" as never, { sessionId } as never)
            archived.splice(archived.indexOf(sessionId), 1)
            return { archivedSessionIds: [...archived] }
        }
        const target = live.get(sessionId)
        if (target === undefined) throw new Error(`session "${sessionId}" is not attached`)
        target.followup({
          content: content as { text: string }[],
          source: { kind: "user", rpcId: requestId, principal: request.peer.principal } as never,
        })
        return { accepted: true }
      },
    },
    typert: {
      register: (contribution: HostRemoteContribution) => {
        typertContributions.add(contribution)
        return async () => {
          typertContributions.delete(contribution)
        }
      },
    },
    storageDomain: {
      open: async (spec: { name: string }) => storage.open(spec.name),
    },
    workspaceRegistry: {
      archivedSessionIds: [] as string[],
      unarchiveSession: async () => {},
      archiveSession: async (id: string) => {
        log.push(`archive ${id}`)
      },
      get: (id: string) => {
        const sessionIds = workspaces.get(id)
        return sessionIds === undefined ? undefined : { sessionIds }
      },
      delete: async (id: string) => {
        log.push(`delete workspace ${id}`)
        return workspaces.delete(id)
      },
      list: () => dshWorkspaces,
    },
    sessionData: {
      create: async () => {
        throw new Error("no seeded session is expected")
      },
    },
    sessionController: {
      create: async (request: { workspaceId: string; agentPreset: string }) => {
        const workspace = dshWorkspaces.find((item) => item.id === request.workspaceId)
        if (workspace === undefined) throw new Error("workspace/not-found")
        const created = agent(
          `ws-${workspace.sessionIds.length + 1}`,
          request.agentPreset,
          request.agentPreset,
          ["read", "bash"],
          { cwd: workspace.path },
        )
        live.set(created.id, created)
        await root.serial("agent/created" as never, { agent: created } as never)
        await root.serial(
          "agent/status" as never,
          {
            agent: created,
            status: "running",
          } as never,
        )
        workspace.sessionIds.push(created.id)
        log.push(`create ${created.id} in ${workspace.id} ${request.agentPreset}`)
        return { sessionId: created.id, agentPreset: request.agentPreset }
      },
      rename: async () => {},
      resolveAgent: async (sessionId: string) => ({
        agent: {
          followup: (message: { content: { text: string }[]; source: { summary: string } }) => {
            log.push("followup")
            followups.push({
              sessionId,
              text: message.content[0]?.text ?? "",
              summary: message.source.summary,
            })
          },
        },
      }),
    },
    agentDefaultModel: {
      currentSelection: () => ({ ...profileDefault }),
    },
    llm: {
      listProviders: () => [{ id: "p", name: "P" }],
      listModels: async (provider: string) =>
        provider === "p"
          ? [
              { provider: "p", id: "m", name: "M" },
              { provider: "p", id: "light", name: "Light" },
            ]
          : [],
      resolveModelInfo: async (_provider: string, model: string) => ({
        ...(model === "m"
          ? {
              reasoning: {
                efforts: [
                  { id: "low", name: "Low" },
                  { id: "high", name: "High" },
                ],
                defaultEffort: "low",
              },
            }
          : {}),
      }),
      resolveCallConfig: async (config: unknown) => config,
    },
    approval: {
      overrideOf: (session: FakeAgent["session"]) =>
        (lastEvent(session, "approval/policy") as { policy: string } | undefined)?.policy,
      request: async (request: {
        agent?: unknown
        toolName: string
        callId?: string
        reason?: string
        displayReason?: unknown
        signal?: unknown
      }) => {
        approvalRequests.push(request)
        return approvalOutcome
      },
    },
    sandboxPolicy: {
      overrideOf: (session: FakeAgent["session"]) =>
        (lastEvent(session, "sandbox/mode") as { mode: string } | undefined)?.mode,
    },
    workingDirectory: {
      get: (session: FakeAgent["session"]) => {
        const changed = session.events.filter((event) => event.type === "workspace-root/change")
        const last = changed.at(-1)?.data as { cwd: string } | undefined
        return last?.cwd ?? session.header.cwd ?? "/"
      },
    },
    agentPresets: {
      register: async (preset: { id: string; plugins: { id: string }[] }) => {
        if (presets.has(preset.id)) {
          log.push(`duplicate ${preset.id}`)
          throw new Error(`Duplicate agent preset: ${preset.id}`)
        }
        presets.set(preset.id, preset)
        log.push(`register ${preset.id}`)
        return async () => {
          if (releaseDelay === 0) presets.delete(preset.id)
          else setTimeout(() => presets.delete(preset.id), releaseDelay)
        }
      },
      resolve: async (id: string) => ({ id }),
      list: async () => [{ id: "standard" }, { id: "bot-a" }],
      defaultId: "standard",
      composedPreset: (ctx: object) => [...live.values()].find((a) => a.ctx === ctx)?.preset,
      mount: async (ctx: { preset?: string }, id: string) => {
        log.push(`mount ${id} registered=${presets.has(id)}`)
        ctx.preset = id
        return { id }
      },
      serviceFor: (target: FakeAgent) =>
        target.preset?.startsWith("bot-") === true ? vmFs : undefined,
      select: async (target: FakeAgent, id: string) => {
        log.push(`select ${target.id} ${id}`)
        target.preset = id
        root.emit("agent-preset/selected" as never, target.id as never, id as never)
        return id
      },
    },
    tools: {
      include: (registry: IncludedTools) => {
        included.add(registry)
        return () => {
          included.delete(registry)
        }
      },
      getAll: (scope?: FakeAgent) =>
        scope === undefined
          ? globals.map((name) => definition("global", name))
          : visibleEntries(scope),
      get: (name: string, scope?: FakeAgent) =>
        (scope === undefined
          ? globals.map((key) => definition("global", key))
          : visibleEntries(scope)
        ).find((entry) => entry.name === name),
    },
    agents: {
      currentInitiator: () => undefined,
      withoutInitiator: <T>(operation: () => T) => operation(),
      list: () => [...live.values()],
      get: (id: string) => live.get(id),
      create: async (options: {
        sessionId: string
        agentOptions: { provider?: string; model?: string }
        meta: { cwd: string; agentPreset: string }
        setup(agentCtx: unknown, agent: FakeAgent): Promise<void>
      }) => {
        log.push(
          `create ${options.meta.cwd} ${options.meta.agentPreset} model=${options.agentOptions.model}`,
        )
        const created = agent(options.sessionId, undefined, options.meta.agentPreset, undefined, {
          cwd: options.meta.cwd,
        })
        const scope = created.ctx as unknown as { preset?: string; on?: unknown }
        scope.on = () => () => {}
        await options.setup(created.ctx, created)
        created.preset = scope.preset
        live.set(created.id, created)
        await root.serial("agent/created" as never, { agent: created } as never)
        return { agent: created }
      },
    },
  }
  return {
    services,
    toolView,
    peers,
    invocations,
    gatewayFork,
    access,
    accessPolicies,
    storage,
    seed: (domain: string, table: string, key: string, value: unknown) => {
      otherTable(domain, table).set(key, value)
    },
    profileDefault,
    log,
    presets,
    typertContributions,
    globals,
    live,
    approvalRequests,
    setApprovalOutcome: (outcome: string) => {
      approvalOutcome = outcome
    },
    workspaces,
    dshWorkspaces,
    hostTools,
    offered,
    memberships,
    otherTables,
    vmDirs,
    visible,
    async announce(created: FakeAgent) {
      live.set(created.id, created)
      try {
        await root.serial("agent/created" as never, { agent: created } as never)
        await root.serial(
          "agent/status" as never,
          {
            agent: created,
            status: "running",
          } as never,
        )
      } catch (error) {
        live.delete(created.id)
        throw error
      }
      return created
    },
    agent,
    denial: (name: string, target: FakeAgent) => {
      for (const guard of target.guards) {
        const definition = visibleEntries(target).find((entry) => entry.name === name)
        const denial = guard({ name, ...(definition === undefined ? {} : { definition }) })
        if (denial !== undefined) return denial
      }
      return undefined
    },
    setReleaseDelay: (ms: number) => {
      releaseDelay = ms
    },
  }
}

function environmentFake() {
  const ensured: string[] = []
  const targets: Parameters<BotEnvironment["ensure"]>[0][] = []
  const signals: AbortSignal[] = []
  const removed: string[] = []
  const held = new Map<string, (error?: Error) => void>()
  const progress = new Map<string, NonNullable<EnsureOptions["progress"]>>()
  const listeners = new Set<(botId: string) => void>()
  const state: {
    hold: boolean
    inspected: Map<string, BotEnvironmentSpec>
    allowance: BotEnvironmentAllowance
    notices: Map<string, readonly BotEnvironmentNotice[]>
  } = {
    hold: false,
    inspected: new Map(),
    allowance: TEST_ALLOWANCE,
    notices: new Map(),
  }
  const inspections: string[] = []
  const rebuilt: string[] = []
  const environment: BotEnvironment = {
    id: "incus-vm",
    isolate: ["fs", "shell"],
    toolExecutions: ["native", "ptc"],
    workspace: "/home/bot/workspace",
    ensure: (target, options) => {
      ensured.push(target.id)
      targets.push(target)
      if (options?.signal !== undefined) signals.push(options.signal)
      if (options?.progress !== undefined) progress.set(target.id, options.progress)
      if (!state.hold) return Promise.resolve()
      return new Promise((resolve, reject) => {
        held.set(target.id, (error) => (error === undefined ? resolve() : reject(error)))
      })
    },
    remove: async (botId) => {
      removed.push(botId)
    },
    rows: (target) => [{ id: "env-fs", name: "@x/fs", config: { bot: target.id } }],
    capacity: async () => state.allowance,
    inspect: async (botId) => {
      inspections.push(botId)
      return state.inspected.get(botId)
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    upkeep: {
      notices: (botId) => state.notices.get(botId) ?? [],
      rebuild(botId) {
        rebuilt.push(botId)
        for (const listener of listeners) listener(botId)
      },
    },
  }
  return {
    environment,
    inspections,
    rebuilt,
    ensured,
    targets,
    signals,
    removed,
    state,
    changed(botId: string) {
      for (const listener of listeners) listener(botId)
    },
    release(botId: string, error?: Error) {
      held.get(botId)?.(error)
      held.delete(botId)
    },
    report(botId: string, phase: Parameters<NonNullable<EnsureOptions["progress"]>>[0]) {
      progress.get(botId)?.(phase)
    },
  }
}

async function start(
  rows: Map<string, BotRecord>,
  allowedPlugins: string[] = [],
  options: { environment?: boolean; before?: (harness: ReturnType<typeof host>) => void } = {},
) {
  const ctx = new Context()
  const h = host(rows, ctx)
  options.before?.(h)
  const env = environmentFake()
  const serviceFibers = new Map<string, Fiber>()
  for (const [name, body] of Object.entries(h.services)) {
    serviceFibers.set(name, await ctx.plugin(fake(name, body)))
  }
  const load = async () => {
    const fiber = ctx.plugin(core, { greeting: "hi {name}", allowedPlugins })
    await fiber
    if (options.environment !== false) botOf(ctx).registerEnvironment(env.environment)
    const bot = botOf(ctx)
    const attach = Reflect.get(bot, ATTACH_TOOL_VIEW) as AttachToolView
    attach.call(bot, "any", "any", h.toolView)
    return fiber
  }
  const fiber = await load()
  const backend = () => {
    const last = remotes.at(-1)
    if (last === undefined) throw new Error("no bots Remote")
    return last
  }
  const snapshot = () => backend().lifecycle.snapshot()
  const pending = (id: string) => snapshot().pending.find((item) => item.id === id)
  const listed = (id: string) => snapshot().bots.find((item) => item.id === id)
  const created = async (name = "New") => {
    const id = await backend().lifecycle.create({
      name,
      avatar,
      workstation: false,
      language: "en",
      timezone: "Asia/Tokyo",
      channels: [],
    })
    return vi.waitFor(
      () => {
        const view = listed(id)
        if (view === undefined) throw new Error(`bot ${id} is not listed yet`)
        return view
      },
      { timeout: 2_000, interval: 10 },
    )
  }
  return {
    ...h,
    ctx,
    fiber,
    load,
    env,
    backend,
    snapshot,
    pending,
    listed,
    created,
    serviceFibers,
  }
}

interface PluginRowLike {
  readonly id: string
  readonly name?: string
  readonly config?: { readonly token?: string }
}

const avatar = { kind: "character", character: "capsule", color: "#6366F1" } as const
const flush = () => new Promise((resolve) => setTimeout(resolve, 20))

function bot(extra: Partial<BotRecord> = {}): BotRecord {
  return {
    name: "A",
    avatar,
    mainSessionId: "m",
    mainOnBotPreset: true,
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  }
}

describe("bot-core Config", () => {
  it("resolves an omitted config to every default, the files caps as before", () => {
    const config = core.Config({})
    expect(config.files).toEqual(DEFAULT_FILES_LIMITS)
    expect(config).toMatchObject({
      greeting: core.DEFAULT_GREETING,
      allowedPlugins: [],
      allowedHostTools: [],
      environment: core.DEFAULT_ENVIRONMENT,
    })
  })

  it("fills the caps a partial files config leaves out", () => {
    const config = core.Config({ files: { maxBytes: 10, search: { ripgrep: "/opt/rg" } } })
    expect(config.files).toEqual({
      ...DEFAULT_FILES_LIMITS,
      maxBytes: 10,
      search: { ...DEFAULT_FILES_LIMITS.search, ripgrep: "/opt/rg" },
    })
  })

  it("caps what one session fetch saves apart from what a channel receives", () => {
    const config = core.Config({})
    expect(config.sessions.fetch.maxBytes).toBe(1024 * 1024 * 1024)
    expect(config.channels.attachments.maxFileBytes).toBe(25 * 1024 * 1024)
    const changed = core.Config({
      sessions: { fetch: { maxBytes: 42 } },
      channels: { attachments: { maxFileBytes: 1000 } },
    })
    expect(changed.sessions.fetch.maxBytes).toBe(42)
    expect(changed.channels.attachments.maxFileBytes).toBe(1000)
    expect(() =>
      core.Config({ sessions: { fetch: { maxBytes: 4 * 1024 * 1024 * 1024 + 1 } } }),
    ).toThrow()
  })
})

const RUNNING = releaseSourceOf(
  JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")),
).version

const githubReleases = { urls: [] as string[] }

describe("bot-core apply", () => {
  beforeEach(() => {
    githubReleases.urls.length = 0
    vi.stubGlobal("fetch", async (url: string) => {
      githubReleases.urls.push(url)
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            tag_name: `v${RUNNING}`,
            draft: false,
            body: "What changed",
            html_url: `https://github.com/1outres/dsh-bots/releases/tag/v${RUNNING}`,
          },
        ],
      }
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("opens the welcome guide on a new installation and finishes it once the guide's bot is listed", async () => {
    await start(new Map())
    const panel = onboardingPanels.at(-1)
    if (panel === undefined) throw new Error("no onboarding Remote")
    expect(panel.view()).toMatchObject({
      version: RUNNING,
      welcome: { status: "open" },
      releaseNotes: [],
    })
    const { id } = await panel.createBot(
      {
        name: "First",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      },
      [],
    )
    expect(panel.view().welcome).toEqual({ status: "creating", botId: id })
    await expect(
      panel.createBot(
        {
          name: "Second",
          avatar,
          workstation: false,
          language: "en",
          timezone: "UTC",
          channels: [],
        },
        [],
      ),
    ).rejects.toMatchObject({ code: "bot-onboarding/closed" })
    await vi.waitFor(() => expect(panel.view().welcome).toEqual({ status: "done", botId: id }), {
      timeout: 2_000,
      interval: 10,
    })
  })

  it("shows an existing installation the release notes instead of the guide", async () => {
    await start(new Map([["a", bot()]]))
    const panel = onboardingPanels.at(-1)
    expect(panel?.view().welcome).toEqual({ status: "done" })
    await vi.waitFor(() =>
      expect(panel?.view().releaseNotes.map((note) => note.version)).toEqual([RUNNING]),
    )
    expect(githubReleases.urls).toEqual([
      "https://api.github.com/repos/1outres/dsh-bots/releases?per_page=100&page=1",
    ])
  })

  it("registers its Remote's declared contract with typert", async () => {
    const { typertContributions } = await start(new Map())
    expect([...typertContributions]).toEqual([HOST_REMOTE_CONTRIBUTION])
  })

  it("registers stored bots' presets first, and repairs a missing Main after it", async () => {
    const rows = new Map<string, BotRecord>([
      ["a", bot({ mainSessionId: undefined, mainOnBotPreset: undefined })],
    ])
    const { log, presets } = await start(rows)
    await flush()
    expect(presets.has("bot-a")).toBe(true)
    expect(log.slice(0, 3)).toEqual([
      "register bot-a",
      "create /home/bot/workspace bot-a model=m",
      "mount bot-a registered=true",
    ])
    expect(rows.get("a")?.mainOnBotPreset).toBe(true)
  })

  it("serves a bot session's files only through its own preset's environment fs", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx, presets } = await start(rows)
    await flush()
    const files = fileRemotes.at(-1)
    if (files === undefined) throw new Error("no botFiles Remote")
    const codeOf = (promise: Promise<unknown>) =>
      promise.then(
        () => "ok",
        (error: { code?: string }) => error.code,
      )
    expect(await codeOf(files.stat("w1", "notes.md"))).toBe("bot-file/not-bot-session")
    expect(await codeOf(files.stat("m", "notes.md"))).toBe("bot-file/unavailable")
    const vmFs = {
      resolve: async (path: string, options?: { cwd?: string }) => ({
        key: path.startsWith("/") ? path : `${options?.cwd}/${path}`,
      }),
      processPath: (target: { key: string }) => target.key,
      lstat: async () => ({ version: "v1", type: "file" }),
      stat: async () => ({ version: "v1", type: "file", size: 3 }),
    }
    const group = presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const row = group.config.find((entry) => entry.id === "env-bot-core-files")
    const token = row?.config?.token
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    const service = botOf(ctx) as unknown as Record<symbol, AttachEnvironmentServices>
    const attach = (with_: string) =>
      service[ATTACH_ENVIRONMENT_SERVICES]?.call(service, "a", with_, {
        fs: () => vmFs,
        subprocess: () => undefined,
        tcp: () => undefined,
      }) ?? (() => {})
    const forged = attach("0".repeat(64))
    expect(await codeOf(files.stat("m", "notes.md"))).toBe("bot-file/unavailable")
    forged()
    const detach = attach(token ?? "")
    await expect(files.stat("m", "notes.md")).resolves.toEqual({
      absolutePath: "/home/bot/workspace/notes.md",
      version: "v1",
      bytes: 3,
    })
    detach()
    expect(await codeOf(files.stat("m", "notes.md"))).toBe("bot-file/unavailable")
  })

  it("serves a bot session's notes only through its registered revision's environment fs", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx, presets } = await start(rows)
    await flush()
    const panel = notesPanels.at(-1)
    if (panel === undefined) throw new Error("no botNotes Remote")
    const codeOf = (promise: Promise<unknown>) =>
      promise.then(
        () => "ok",
        (error: { code?: string }) => error.code,
      )
    expect(await codeOf(panel.list("w1", undefined))).toBe("bot-note/not-bot-session")
    expect(() => panel.botOf("w1")).toThrow("not a session of a bot")
    expect(await codeOf(panel.list("m", undefined))).toBe("bot-note/unavailable")
    const vmFs = memoryNotesFs()
    vmFs.put(
      "/home/bot/workspace/notes/0193f2a0-0000-7000-8000-000000000001.md",
      "---\ntitle: Alice\ntype: person\nsummary: A friend.\n---\nHello.\n",
    )
    const group = presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-files")?.config?.token
    const service = botOf(ctx) as unknown as Record<symbol, AttachEnvironmentServices>
    const attach = (with_: string) =>
      service[ATTACH_ENVIRONMENT_SERVICES]?.call(service, "a", with_, {
        fs: () => vmFs,
        subprocess: () => undefined,
        tcp: () => undefined,
      }) ?? (() => {})
    const forged = attach("0".repeat(64))
    expect(await codeOf(panel.list("m", undefined))).toBe("bot-note/unavailable")
    forged()
    const detach = attach(token ?? "")
    const listing = await panel.list("m", undefined)
    expect(listing.notes.map((note) => note.title)).toEqual(["Alice"])
    detach()
    expect(await codeOf(panel.list("m", undefined))).toBe("bot-note/unavailable")
  })

  it("creates sessions through the bot service, under the bot's preset", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx, log } = await start(rows)
    await flush()
    await expect(botOf(ctx).createSession("a")).resolves.toMatchObject({
      sessionId: expect.any(String),
    })
    expect(log).toContain("create /home/bot/workspace bot-a model=m")
    expect(log).toContain("mount bot-a registered=true")
    expect(
      botOf(ctx)
        .templates()
        .map((template) => template.id),
    ).toEqual(["default"])
  })

  describe("model roles", () => {
    const light = { kind: "fixed", provider: "p", model: "light" } as const
    const selections = (agent: FakeAgent) =>
      agent.session.events.filter((event) => event.type === "model/selection").map((e) => e.data)

    it("gives a bot stored before model roles the defaults, and starts its sessions on DSH's default", async () => {
      const h = await start(new Map([["a", bot()]]))
      expect(botOf(h.ctx).models("a")).toEqual({
        botId: "a",
        models: core.DEFAULT_BOT_MODELS,
        mainPending: false,
      })
      await flush()
      const { sessionId } = await botOf(h.ctx).createSession("a")
      expect(h.log).toContain("create /home/bot/workspace bot-a model=m")
      const created = h.live.get(sessionId) as FakeAgent
      expect(selections(created)).toEqual([])
      h.profileDefault.model = "light"
      await botOf(h.ctx).createSession("a")
      expect(h.log).toContain("create /home/bot/workspace bot-a model=light")
    })

    it("starts new sessions on a fixed main model, recorded on the session", async () => {
      const h = await start(new Map([["a", bot()]]))
      await botOf(h.ctx).configureModels("a", { main: { ...light, reasoningEffort: undefined } })
      const { sessionId } = await botOf(h.ctx).createSession("a")
      expect(h.log).toContain("create /home/bot/workspace bot-a model=light")
      expect(selections(h.live.get(sessionId) as FakeAgent)).toEqual([
        { provider: "p", model: "light" },
      ])
    })

    it("applies a main change to the live Main at once, and leaves other sessions alone", async () => {
      const h = await start(new Map([["a", bot()]]))
      const main = await h.announce(h.agent("m", "bot-a", "bot-a"))
      const other = await h.announce(h.agent("s1", "bot-a", "bot-a"))
      const view = await botOf(h.ctx).configureModels("a", {
        main: { kind: "fixed", provider: "p", model: "m", reasoningEffort: "high" },
      })
      expect(view.mainPending).toBe(true)
      await vi.waitFor(() => expect(botOf(h.ctx).models("a").mainPending).toBe(false))
      expect(selections(main)).toEqual([{ provider: "p", model: "m", reasoningEffort: "high" }])
      expect(selections(other)).toEqual([])
      await botOf(h.ctx).configureModels("a", { utility: light })
      await flush()
      expect(selections(main)).toHaveLength(1)
    })

    it("applies a main change made while the Main was not loaded when its Agent is next loaded, once", async () => {
      const h = await start(new Map([["a", bot()]]))
      await botOf(h.ctx).configureModels("a", { main: light })
      await flush()
      expect(botOf(h.ctx).models("a").mainPending).toBe(true)
      const main = await h.announce(h.agent("m", "bot-a", "bot-a"))
      await vi.waitFor(() => expect(botOf(h.ctx).models("a").mainPending).toBe(false))
      expect(selections(main)).toEqual([{ provider: "p", model: "light" }])
      main.model.select({ provider: "p", model: "m" })
      await h.announce(Object.assign(h.agent("m", "bot-a", "bot-a"), { session: main.session }))
      await flush()
      expect(selections(main).at(-1)).toEqual({ provider: "p", model: "m" })
    })

    it("refuses a route DSH cannot run and stores nothing", async () => {
      const h = await start(new Map([["a", bot()]]))
      const { models } = h.backend()
      const refusal = (change: unknown) =>
        models.configure("a", change).then(
          () => undefined,
          (error: { code?: string; details?: unknown }) => ({
            code: error.code,
            details: error.details,
          }),
        )
      expect(await refusal({ main: { kind: "fixed", provider: "q", model: "m" } })).toEqual({
        code: "bot-models/unknown-provider",
        details: { role: "main" },
      })
      expect(await refusal({ utility: { kind: "fixed", provider: "p", model: "nope" } })).toEqual({
        code: "bot-models/unknown-model",
        details: { role: "utility" },
      })
      expect(
        await refusal({
          delegates: [
            light,
            { kind: "fixed", provider: "p", model: "light", reasoningEffort: "high" },
          ],
        }),
      ).toEqual({ code: "bot-models/invalid-effort", details: { role: "delegates", index: 1 } })
      expect(
        await refusal({
          main: { kind: "fixed", provider: "p", model: "m", reasoningEffort: "max" },
        }),
      ).toMatchObject({
        code: "bot-models/invalid-effort",
      })
      expect(await refusal({ helper: light })).toMatchObject({ code: "gateway/bad-request" })
      expect(await refusal({ delegates: [light, light] })).toMatchObject({
        code: "gateway/bad-request",
      })
      expect(await refusal({ main: { kind: "fixed", provider: "p" } })).toMatchObject({
        code: "gateway/bad-request",
      })
      expect(models.view("a").models).toEqual(core.DEFAULT_BOT_MODELS)
      expect(() => models.view("zz")).toThrow(
        expect.objectContaining({ code: "bot-models/not-found" }),
      )
    })

    it("refuses to start a session on a stored main model that DSH no longer offers", async () => {
      const h = await start(new Map([["a", bot()]]))
      await botOf(h.ctx).configureModels("a", { main: light })
      const llm = h.ctx.get("llm") as { listModels: typeof h.services.llm.listModels }
      llm.listModels = async () => [{ provider: "p", id: "m", name: "M" }]
      await expect(botOf(h.ctx).createSession("a")).rejects.toMatchObject({
        code: "bot-models/unknown-model",
      })
      expect(h.log.some((line) => line.includes("model=light"))).toBe(false)
    })

    it("creates a bot with its models, its Main on the main model", async () => {
      const h = await start(new Map())
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
        models: { main: light, delegates: [light, { kind: "profile-default" }] },
      })
      const view = await vi.waitFor(() => {
        const listed = h.listed(id)
        if (listed === undefined) throw new Error("not listed yet")
        return listed
      })
      const main = h.live.get(view.mainSessionId) as FakeAgent
      expect(selections(main)).toEqual([{ provider: "p", model: "light" }])
      expect(botOf(h.ctx).models(id)).toEqual({
        botId: id,
        models: {
          main: light,
          utility: { kind: "profile-default" },
          delegates: [light, { kind: "profile-default" }],
        },
        mainPending: false,
      })
      await expect(
        h.backend().lifecycle.create({
          name: "Bad",
          avatar,
          workstation: false,
          language: "en",
          timezone: "Asia/Tokyo",
          channels: [],
          models: { main: { kind: "fixed", provider: "q", model: "m" } },
        }),
      ).rejects.toMatchObject({ code: "bot-models/unknown-provider" })
      expect(botOf(h.ctx).botIds()).toEqual([id])
    })

    it("lists DSH's providers, models and efforts with its default, and forgets a deleted bot's models", async () => {
      const h = await start(new Map([["a", bot()]]))
      expect(await h.backend().models.catalog()).toEqual({
        profileDefault: { provider: "p", model: "m" },
        providers: [
          {
            id: "p",
            name: "P",
            models: [
              {
                id: "m",
                name: "M",
                reasoning: {
                  efforts: [
                    { id: "low", name: "Low" },
                    { id: "high", name: "High" },
                  ],
                  defaultEffort: "low",
                },
              },
              { id: "light", name: "Light" },
            ],
          },
        ],
        failures: [],
      })
      await expect(botOf(h.ctx).resolveModel({ kind: "profile-default" })).resolves.toEqual({
        provider: "p",
        model: "m",
      })
      await h.backend().lifecycle.remove("a")
      await vi.waitFor(() =>
        expect(() => botOf(h.ctx).models("a")).toThrow(
          expect.objectContaining({ code: "bot-models/not-found" }),
        ),
      )
    })
  })

  it("serves the schedule row: the Main session manages jobs; other sessions see no schedule tool", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-schedule")?.config?.token
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    await h.announce(h.agent("m", "bot-a", "bot-a"))
    await h.announce(h.agent("s1", "bot-a", "bot-a"))
    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      { type: "turn/start", data: { turn: 1 } } as never,
    )
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const available = (service[SCHEDULE_TOOL_AVAILABLE] as ScheduleToolAvailable).bind(service)
    const call = (service[CALL_SCHEDULE_TOOL] as CallScheduleTool).bind(service)
    expect(available("a", token ?? "", "m", "schedule")).toBe(true)
    expect(available("a", token ?? "", "m", "schedule_result")).toBe(false)
    expect(available("a", token ?? "", "s1", "schedule")).toBe(false)
    expect(available("a", "0".repeat(64), "m", "schedule")).toBe(false)
    expect(botOf(h.ctx).bots()[0]?.timezone).toBe(
      new Intl.DateTimeFormat().resolvedOptions().timeZone,
    )
    const created = await call("a", token ?? "", {
      agentId: "m",
      tool: "schedule",
      args: {
        action: "create",
        name: "Later",
        mode: "main",
        schedule: { kind: "after", delay: "2h" },
        instruction: "Remind the user.",
        timezone: "UTC",
      },
    })
    expect(created.text).toContain('"Later"')
    await expect(
      call("a", token ?? "", { agentId: "s1", tool: "schedule", args: { action: "list" } }),
    ).rejects.toThrow(/Main session and in a scheduled run/)
  })

  it("serves the sessions row: the Main session starts, follows, archives and releases a managed session", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-sessions")?.config?.token
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    await h.announce(h.agent("m", "bot-a", "bot-a"))
    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      { type: "turn/start", data: { turn: 1 } } as never,
    )
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const available = (service[SESSION_TOOLS_AVAILABLE] as SessionToolsAvailable).bind(service)
    const callTool = (service[CALL_SESSION_TOOL] as CallSessionTool).bind(service)
    const call = (botId: string, token: string, request: Parameters<CallSessionTool>[2]) =>
      callTool(botId, token, request, new AbortController().signal)
    expect(available("a", token ?? "", "m")).toBe(true)
    expect(available("a", "0".repeat(64), "m")).toBe(false)
    const invalidated = h.access.invalidated

    await expect(
      call("a", token ?? "", {
        agentId: "m",
        tool: "session_start",
        args: { target: "bot", title: "Sum", instruction: "Add 1 and 2.", model: "p/light" },
      }),
    ).rejects.toThrow("no delegate models")
    const started = await call("a", token ?? "", {
      agentId: "m",
      tool: "session_start",
      args: { target: "bot", title: "Sum", instruction: "Add 1 and 2." },
    })
    const { session } = started.data as { session: { sessionId: string; answerer: string } }
    expect(session.answerer).toBe("main")
    expect(h.memberships.get(session.sessionId)).toMatchObject({ botId: "a", startedBy: "main" })
    const child = h.live.get(session.sessionId) as FakeAgent
    expect(child.followed.map((message) => message.source)).toEqual([
      {
        kind: "user",
        rpcId: expect.any(String),
        principal: { kind: "dsh-bot", botId: "a", via: "main" },
      },
    ])
    expect(child.followed[0]?.content.map((block) => block.text)).toEqual(["Add 1 and 2."])
    expect(h.invocations.map((call) => call.request)).toEqual([
      {
        requestId: expect.any(String),
        sessionId: session.sessionId,
        mode: "queue",
        content: [{ type: "text", text: "Add 1 and 2." }],
        clientTimeZone: expect.any(String),
      },
    ])
    expect(h.peers).toEqual([
      { principal: { kind: "dsh-bot", botId: "a", via: "main" }, disposed: false },
    ])
    expect(h.access.invalidated).toBe(invalidated + 1)
    expect(available("a", token ?? "", session.sessionId)).toBe(false)
    await expect(
      call("a", token ?? "", { agentId: session.sessionId, tool: "session_list", args: {} }),
    ).rejects.toThrow("only in the bot's Main session")

    h.ctx.emit(
      "session/event" as never,
      { id: session.sessionId } as never,
      { type: "turn/start", data: { turn: 1 } } as never,
    )
    h.ctx.emit(
      "session/event" as never,
      { id: session.sessionId } as never,
      { type: "turn/end", data: { turn: 1, reason: { kind: "completed" } } } as never,
    )
    await flush()
    const notices = [...(h.otherTables.get("dsh_bot_notices:notices")?.values() ?? [])] as {
      topic: string
      text: string
    }[]
    expect(
      notices.filter((notice) => notice.topic === "session").map((notice) => notice.text),
    ).toEqual([
      `[session] "Sum" (${session.sessionId}) — turn completed. Read it with session_read.`,
    ])

    const listed = await call("a", token ?? "", { agentId: "m", tool: "session_list", args: {} })
    expect(listed.text).toContain(`- ${session.sessionId} "Sum": started by you`)
    await call("a", token ?? "", {
      agentId: "m",
      tool: "session_send",
      args: { session_id: session.sessionId, message: "And 3.", mode: "steer" },
    })
    expect(child.followed.at(-1)?.content.map((block) => block.text)).toEqual(["And 3."])
    await call("a", token ?? "", {
      agentId: "m",
      tool: "session_archive",
      args: { session_id: session.sessionId },
    })
    expect(h.log).toContain(`archive ${session.sessionId}`)
    expect(h.invocations.at(-1)).toMatchObject({
      action: "workspace/archiveSession",
      principal: { kind: "dsh-bot", botId: "a", via: "main" },
      request: { sessionId: session.sessionId, stopActivity: true },
    })
    const archived = await call("a", token ?? "", { agentId: "m", tool: "session_list", args: {} })
    expect(archived.text).toContain(
      `- ${session.sessionId} "Sum": started by you; questions answered by you; archived`,
    )
    await expect(
      call("a", token ?? "", {
        agentId: "m",
        tool: "session_send",
        args: { session_id: session.sessionId, message: "more" },
      }),
    ).rejects.toThrow("bring it back with session_unarchive first")
    await call("a", token ?? "", {
      agentId: "m",
      tool: "session_unarchive",
      args: { session_id: session.sessionId },
    })
    await flush()
    expect(h.log).toContain(`unarchive ${session.sessionId}`)
    expect(
      (await call("a", token ?? "", { agentId: "m", tool: "session_list", args: {} })).text,
    ).not.toContain("archived")
    await call("a", token ?? "", {
      agentId: "m",
      tool: "session_release",
      args: { session_id: session.sessionId },
    })
    expect(h.access.invalidated).toBeGreaterThan(invalidated + 2)
    await expect(
      call("a", token ?? "", {
        agentId: "m",
        tool: "session_send",
        args: { session_id: session.sessionId, message: "more" },
      }),
    ).rejects.toThrow("not managed")
  })

  it("forks a managed session as the Main, recording the fork as started by the Main", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-sessions")?.config?.token
    await h.announce(h.agent("m", "bot-a", "bot-a"))
    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      { type: "turn/start", data: { turn: 1 } } as never,
    )
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const callTool = (service[CALL_SESSION_TOOL] as CallSessionTool).bind(service)
    const call = (botId: string, token: string, request: Parameters<CallSessionTool>[2]) =>
      callTool(botId, token, request, new AbortController().signal)
    const started = await call("a", token ?? "", {
      agentId: "m",
      tool: "session_start",
      args: { target: "bot", title: "Sum", instruction: "Add 1 and 2." },
    })
    const { session } = started.data as { session: { sessionId: string } }
    h.gatewayFork.run = async () =>
      (await h.announce(h.agent("f9", "bot-a", "bot-a", undefined, { isSeeded: true }))).id
    const forked = await call("a", token ?? "", {
      agentId: "m",
      tool: "session_fork",
      args: { session_id: session.sessionId, title: "Other way" },
    })
    expect(forked.text).toContain('into session f9 "Other way"')
    expect(h.memberships.get("f9")).toMatchObject({ botId: "a", startedBy: "main" })
    expect(h.invocations.slice(-2).map((entry) => entry.action)).toEqual([
      "session/fork",
      "session/rename",
    ])
    expect(h.log).toContain("rename f9")
    await h.announce(h.agent("f8", "bot-a", "bot-a", undefined, { isSeeded: true }))
    await flush()
    expect(h.memberships.get("f8")?.startedBy).toBeUndefined()
  })

  it("starts a Workspace session for the Main as an ordinary DSH session under the grant, never a bot's", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows, [], {
      before: (harness) => {
        harness.dshWorkspaces.push({ id: "w1", title: "Site", path: "/tmp/site", sessionIds: [] })
        harness.otherTables.set(
          "dsh_bot_managed_sessions:workspaces",
          new Map([
            [
              "a/w1",
              {
                botId: "a",
                workspaceId: "w1",
                agentPreset: "standard",
                permission: { sandbox: "workspace-write", approval: "ask" },
                model: { kind: "fixed", provider: "p", model: "light" },
                since: 1,
              },
            ],
          ]),
        )
      },
    })
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-sessions")?.config?.token
    await h.announce(h.agent("m", "bot-a", "bot-a"))
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const callTool = (service[CALL_SESSION_TOOL] as CallSessionTool).bind(service)
    const call = (botId: string, token: string, request: Parameters<CallSessionTool>[2]) =>
      callTool(botId, token, request, new AbortController().signal)
    const startInWorkspace = () =>
      call("a", token ?? "", {
        agentId: "m",
        tool: "session_start",
        args: { target: "workspace:w1", title: "Fix", instruction: "Fix the site." },
      })
    await expect(startInWorkspace()).rejects.toThrow("saw start")
    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      { type: "turn/start", data: { turn: 1 } } as never,
    )
    const started = await startInWorkspace()
    const { session } = started.data as { session: { sessionId: string; answerer: string } }
    expect(session).toMatchObject({ sessionId: "ws-1", answerer: "owner" })
    expect(h.log).toContain("create ws-1 in w1 standard")
    expect(h.memberships.has("ws-1")).toBe(false)
    const child = h.live.get("ws-1") as FakeAgent
    expect(child.masks.size).toBe(0)
    expect(child.guards.size).toBe(0)
    expect(lastEvent(child.session, "sandbox/mode")).toEqual({ mode: "workspace-write" })
    expect(lastEvent(child.session, "approval/policy")).toEqual({ policy: "ask" })
    expect(lastEvent(child.session, "model/selection")).toEqual({ provider: "p", model: "light" })
    expect(child.followed[0]?.content.map((block) => block.text)).toEqual(["Fix the site."])
    expect(child.followed[0]?.source).toMatchObject({
      principal: { kind: "dsh-bot", botId: "a", via: "main" },
    })

    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      {
        type: "user/message",
        data: {
          content: [{ type: "text", text: "[Discord · DM · Bob (@bob)]\nread it" }],
          source: { kind: "user" },
        },
      } as never,
    )
    const stop = new AbortController()
    const asking = callTool(
      "a",
      token ?? "",
      { agentId: "m", tool: "session_read", args: { session_id: "ws-1" } },
      stop.signal,
    )
    await flush()
    stop.abort()
    await expect(asking).rejects.toThrow("withdrawn before an answer")
  })

  it("lets a turn a peer bot wrote in use a Workspace session only once the owner approves, at the Gateway too", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows, [], {
      before: (harness) => {
        harness.dshWorkspaces.push({ id: "w1", title: "Site", path: "/tmp/site", sessionIds: [] })
        harness.otherTables.set(
          "dsh_bot_managed_sessions:workspaces",
          new Map([
            [
              "a/w1",
              {
                botId: "a",
                workspaceId: "w1",
                agentPreset: "standard",
                permission: { sandbox: "workspace-write", approval: "ask" },
                model: { kind: "fixed", provider: "p", model: "light" },
                since: 1,
              },
            ],
          ]),
        )
      },
    })
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-sessions")?.config?.token
    await h.announce(h.agent("m", "bot-a", "bot-a"))
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const callTool = (service[CALL_SESSION_TOOL] as CallSessionTool).bind(service)
    const emit = (type: string, data: unknown) =>
      h.ctx.emit("session/event" as never, { id: "m" } as never, { type, data } as never)
    emit("turn/start", { turn: 1 })
    emit("user/message", {
      content: [{ type: "text", text: "[peer] …" }],
      source: { kind: "bot-peer", form: "notice", summary: "Message from Bee" },
    })
    const panel = interactionPanels.at(-1) as InteractionPanel
    const starting = callTool(
      "a",
      token ?? "",
      {
        agentId: "m",
        tool: "session_start",
        args: { target: "workspace:w1", title: "Fix", instruction: "Fix the site." },
      },
      new AbortController().signal,
    )
    await flush()
    const card = panel.snapshot("m").open[0]?.interaction
    expect(card).toMatchObject({
      kind: "approval",
      subject: "workspace_session",
      actions: ["allow-once", "allow-turn", "reject"],
    })
    expect(
      await panel.answer(
        "m",
        card?.id ?? "",
        { kind: "approval", action: "allow-once" },
        "answer-1",
      ),
    ).toEqual({ accepted: true })
    const started = await starting
    const { session } = started.data as { session: { sessionId: string } }
    expect(h.invocations.at(-1)).toMatchObject({
      action: "session/prompt",
      principal: { kind: "dsh-bot", botId: "a", via: "peer" },
      request: { sessionId: session.sessionId },
    })
    const peerReach = () =>
      h.accessPolicies
        .get("dsh-bot")
        ?.bindings({ kind: "dsh-bot", botId: "a", via: "peer" })
        .map((binding) => binding.resource.id)
    expect(peerReach()).not.toContain(session.sessionId)
    const reading = callTool(
      "a",
      token ?? "",
      {
        agentId: "m",
        tool: "session_send",
        args: { session_id: session.sessionId, message: "go" },
      },
      new AbortController().signal,
    )
    await flush()
    const second = panel.snapshot("m").open[0]?.interaction
    await panel.answer(
      "m",
      second?.id ?? "",
      { kind: "approval", action: "allow-turn" },
      "answer-2",
    )
    await reading
    expect(peerReach()).toContain(session.sessionId)
    emit("turn/start", { turn: 2 })
    expect(peerReach()).not.toContain(session.sessionId)
  })

  it("serves the settings row: the Main changes a free setting its owner asked for, and the history keeps it", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-settings")?.config?.token
    await h.announce(h.agent("m", "bot-a", "bot-a"))
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const call = (service[CALL_SETTINGS_TOOL] as CallSettingsTool).bind(service)
    const signal = new AbortController().signal
    const change = () =>
      call(
        "a",
        token ?? "",
        {
          agentId: "m",
          args: {
            action: "change",
            area: "general",
            changes: [{ key: "timezone", value: "Europe/Paris" }],
            reason: "moved",
          },
        },
        signal,
      )
    expect(
      (await call("a", token ?? "", { agentId: "m", args: { action: "describe" } }, signal)).text,
    ).toContain("general — ")
    await expect(change()).rejects.toThrow("saw start")
    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      { type: "turn/start", data: { turn: 1 } } as never,
    )
    h.ctx.emit(
      "session/event" as never,
      { id: "m" } as never,
      {
        type: "user/message",
        data: { content: [{ type: "text", text: "move me" }], source: { kind: "user" } },
      } as never,
    )
    expect((await change()).text).toContain("Changed general")
    expect(
      botOf(h.ctx)
        .bots()
        .find((entry) => entry.id === "a")?.timezone,
    ).toBe("Europe/Paris")
    expect(
      botOf(h.ctx)
        .settingsAreas()
        .map((area) => area.id),
    ).toContain("general")
  })

  it("serves the feedback row once the owner turns a bot on, with the session's model and the running versions", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const group = h.presets.get("bot-a")?.plugins[0] as unknown as { config: PluginRowLike[] }
    const token = group.config.find((entry) => entry.id === "env-bot-core-feedback")?.config?.token
    expect(token).toBeDefined()
    const main = h.agent("m", "bot-a", "bot-a")
    await h.announce(main)
    main.model.select({ provider: "p", model: "big" })
    const service = botOf(h.ctx) as unknown as Record<symbol, unknown>
    const call = (service[CALL_FEEDBACK_TOOL] as CallFeedbackTool).bind(service)
    const report = {
      action: "report",
      kind: "friction",
      title: "Slow file listing",
      tried: "List the workspace",
      happened: "It took a minute",
      wanted: "Faster listing",
    }
    await expect(call("a", token ?? "", { agentId: "m", args: report })).rejects.toThrow(
      "feedback is not available in this session",
    )
    const panel = feedbackPanels.at(-1) as FeedbackPanel
    const owner = { kind: "owner" }
    expect(() => panel.view({ kind: "guest" })).toThrow("only the owner")
    await panel.setEnabled(owner, "a", true)
    await expect(call("a", token ?? "", { agentId: "m", args: report })).rejects.toThrow(
      "feedback is not available in this session",
    )
    await panel.setFeatureEnabled(owner, true)
    expect(
      botOf(h.ctx)
        .settingsAreas()
        .map((area) => area.id),
    ).not.toContain("feedback")
    expect((await call("a", token ?? "", { agentId: "m", args: report })).text).toMatch(
      /^Sent feedback fb-[0-9a-f]{12}\./,
    )
    const [summary] = panel.view(owner).reports
    expect(summary).toMatchObject({
      bot: { botId: "a", name: "A", deleted: false },
      sessionKind: "main",
    })
    expect(panel.report(owner, summary?.id).origin).toEqual({
      sessionId: "m",
      sessionKind: "main",
      version: manifest.version,
      dshVersion: dshManifest.version,
      model: { provider: "p", model: "big" },
    })
    await expect(call("a", "forged", { agentId: "m", args: { action: "list" } })).rejects.toThrow(
      "was not registered",
    )
  })

  it("opens Spaces under DSH's home and serves them on the webServer once both are there", async () => {
    const routes: {
      kind: string
      path: string
      handler(request: unknown, response: unknown): Promise<void>
    }[] = []
    const upgrades: string[] = []
    const h = await start(new Map([["a", bot()]]), [], {
      before: (harness) => {
        Object.assign(harness.services, {
          webServer: {
            register(route: (typeof routes)[number]) {
              routes.push(route)
              return () => {}
            },
            registerUpgrade(route: { path: string }) {
              upgrades.push(route.path)
              return () => {}
            },
          },
        })
      },
    })
    const spaceRoutes = () =>
      routes.filter((route) => route.kind === "prefix").map((route) => [route.kind, route.path])
    expect(spaceRoutes()).toEqual([])
    const home = mkdtempSync(join(tmpdir(), "bot-core-spaces-"))
    try {
      h.ctx.provide("dshHomePath", (...segments: string[]) => join(home, ...segments))
      await vi.waitFor(() => expect(spaceRoutes()).toEqual([["prefix", "/bot-spaces"]]), {
        timeout: 2_000,
        interval: 10,
      })
      expect(upgrades).toEqual(["/bot-spaces/ws"])
      expect(existsSync(join(home, "bot-core", "spaces", "blobs"))).toBe(true)
      expect(botOf(h.ctx).spaces("a")).toEqual([])
    } finally {
      rmSync(home, { recursive: true, force: true })
    }
  })

  it("marks a Main that predates bot presets, and locks it down", async () => {
    const rows = new Map([["a", bot({ mainOnBotPreset: undefined })]])
    const h = await start(rows)
    const { ctx, announce, agent } = h
    await flush()
    expect(botOf(ctx).presetOf("a")).toEqual({
      id: "bot-a",
      ready: true,
      template: "default",
      legacyMain: true,
    })
    const main = await announce(agent("m", "standard", "standard"))
    expect(main.masks.size).toBe(1)
    expect(h.denial("read", main)).toMatch(/locked down/)
  })

  it("configures a bot's overlay, previews it, and rejects a malformed one or !!js", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx, presets } = await start(rows)
    await flush()
    const api = botOf(ctx)
    const change = { overlay: [{ op: "remove" as const, id: "tool-web" }] }
    expect(api.previewPreset("a", change)).toMatchObject({ ok: true, template: "default" })
    await expect(api.configurePreset("a", change)).resolves.toMatchObject({ ready: true })
    expect(rows.get("a")?.overlay).toEqual([{ op: "remove", id: "tool-web" }])
    const rowsOf = presets.get("bot-a")?.plugins.map((row) => row.id)
    expect(rowsOf).not.toContain("tool-web")
    await expect(
      api.configurePreset("a", { overlay: [{ op: "remove" }] as never }),
    ).rejects.toThrow("invalid overlay")
    await expect(
      api.configurePreset("a", {
        overlay: [{ op: "add", row: { id: "x", name: "@x/x", disabled: { __jsExpr: "1" } } }],
      }),
    ).rejects.toThrow("Loader expressions")
    await expect(api.configurePreset("a", { template: "nope" })).rejects.toThrow("not registered")
    expect(rows.get("a")?.template).toBeUndefined()
  })

  it("switches a bot to PTC once its environment is ready for it, and stores nothing otherwise", async () => {
    const rows = new Map([["a", bot()]])
    const { presets, env, backend } = await start(rows)
    await flush()
    expect(rows.get("a")?.toolExecution).toBe("native")
    const registry = () =>
      (
        (Reflect.get(presets.get("bot-a")?.plugins[0] ?? {}, "config") ?? []) as PluginRowLike[]
      ).find((row) => row.id === "env-bot-core-tool-registry")?.name
    expect(registry()).toBe("@loutres/dsh-bot-core/tool-registry-native")
    await expect(backend().setToolExecution("a", "ptc")).resolves.toMatchObject({
      id: "a",
      toolExecution: "ptc",
    })
    expect(rows.get("a")?.toolExecution).toBe("ptc")
    expect(env.targets.filter((target) => target.toolExecution === "ptc")).not.toEqual([])
    expect(registry()).toBe("@loutres/dsh-bot-core/tool-registry-ptc")
    await backend().setToolExecution("a", "native")
    expect(registry()).toBe("@loutres/dsh-bot-core/tool-registry-native")
    env.state.hold = true
    const refused = backend().setToolExecution("a", "ptc")
    await flush()
    env.release("a", new Error("the bot VM has no PTC bootstrap"))
    await expect(refused).rejects.toMatchObject({
      reason: "refused",
      message: "the bot VM has no PTC bootstrap",
    })
    expect(rows.get("a")?.toolExecution).toBe("native")
    await expect(backend().setToolExecution("a", "remote")).rejects.toMatchObject({
      reason: "invalid",
    })
    await expect(backend().setToolExecution("zz", "ptc")).rejects.toMatchObject({
      reason: "not-found",
    })
  })

  it("never stores an unvalidated mix of two concurrent changes", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx } = await start(rows)
    await flush()
    const api = botOf(ctx)
    api.registerTemplate({
      id: "slim",
      plugins: [{ id: "persona", name: "@deepseek-ai/dsh-persona" }],
    })
    const results = await Promise.allSettled([
      api.configurePreset("a", { template: "slim" }),
      api.configurePreset("a", { overlay: [{ op: "remove", id: "tool-web" }] }),
    ])
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected"])
    expect(rows.get("a")).toMatchObject({ template: "slim" })
    expect(rows.get("a")?.overlay).toBeUndefined()
  })

  it("rejects a subagent row that would pick a foreign preset", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx } = await start(rows, ["@deepseek-ai/dsh-tool-subagent"])
    await flush()
    await expect(
      botOf(ctx).configurePreset("a", {
        overlay: [
          {
            op: "add",
            row: {
              id: "sub",
              name: "@deepseek-ai/dsh-tool-subagent",
              config: { agentPreset: "standard" },
            },
          },
        ],
      }),
    ).rejects.toThrow("may only use the bot's own preset")
  })

  it("masks bot Agents on agent/created and refuses one it cannot mask", async () => {
    const rows = new Map([["a", bot()]])
    const { announce, agent, visible, denial } = await start(rows)
    await flush()
    const good = await announce(agent("s1", "bot-a", "bot-a"))
    expect(visible(good)).toEqual(["read", "bash"])
    expect(denial("team_task", good)).toMatch(/Host tool/)
    const bad = agent("s2", "bot-a", "bot-a")
    bad.ctx.tools.restrict = () => {
      throw new Error("nope")
    }
    await expect(announce(bad)).rejects.toThrow("could not isolate")
  })

  it("locks down a subagent of a bot Agent that runs another preset", async () => {
    const rows = new Map([["a", bot()]])
    const { announce, agent, visible, denial } = await start(rows)
    await flush()
    await announce(agent("s1", "bot-a", "bot-a"))
    const child = await announce(
      agent("c1", "standard", "standard", ["read", "web_fetch"], {
        parentSession: "s1",
        origin: "subagent",
      }),
    )
    expect(visible(child)).toEqual(["read", "web_fetch"])
    expect(denial("web_fetch", child)).toMatch(/locked down/)
    expect(denial("working_directory", child)).toMatch(/locked down/)
  })

  it("locks down a Workspace session that picked a bot preset", async () => {
    const rows = new Map([["a", bot()]])
    const { announce, agent, visible, services, denial } = await start(rows)
    await flush()
    const stray = await announce(agent("w1", "standard", "standard"))
    expect(visible(stray)).toEqual(["working_directory", "team_task", "read", "bash"])
    await services.agentPresets.select(stray, "bot-a")
    expect(visible(stray)).toEqual(["read", "bash"])
    expect(denial("read", stray)).toMatch(/outside that bot's sessions/)
  })

  it("switches a blank bot session back to the bot's preset", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const draft = await h.announce(h.agent("d1", "standard", "bot-a"))
    expect(h.denial("read", draft)).toMatch(/locked down/)
    await flush()
    expect(h.log).toContain("select d1 bot-a")
    expect(draft.preset).toBe("bot-a")
    expect(h.visible(draft)).toEqual(["read", "bash"])
    expect(h.denial("read", draft)).toBeUndefined()
    await h.services.agentPresets.select(draft, "standard")
    await flush()
    expect(draft.preset).toBe("bot-a")
  })

  it("re-locks a live bot Agent whose preset was switched away, and follows tools/change", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const live = await h.announce(h.agent("s1", "bot-a", "bot-a"))
    h.globals.push("late_tool")
    h.ctx.emit("tools/change" as never)
    expect(h.visible(live)).toEqual(["read", "bash"])
  })

  it("keeps guard and mask across an unload, and takes them over on reload", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const live = await h.announce(h.agent("s1", "bot-a", "bot-a"))
    expect(h.visible(live)).toEqual(["read", "bash"])
    await h.fiber.dispose()
    expect(h.visible(live)).toEqual(["read", "bash"])
    h.globals.push("late_tool")
    expect(h.denial("late_tool", live)).toMatch(/Host tool/)
    await h.load()
    expect(h.visible(live)).toEqual(["read", "bash"])
    expect(live.guards.size).toBe(1)
    expect(live.masks.size).toBe(1)
    await flush()
    expect(h.presets.has("bot-a")).toBe(true)
  })

  it("lets a bot Agent run every tool of its own preset, and refuses Host tools (real wiring)", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const presetTools = ["read", "bash", "edit", "glob", "web_fetch", "skill", "job_list"]
    const live = await h.announce(h.agent("s1", "bot-a", "bot-a", presetTools))
    for (const name of presetTools) expect(h.denial(name, live)).toBeUndefined()
    expect(h.denial("run_code", live)).toBeUndefined()
    expect(h.denial("working_directory", live)).toMatch(/Host tool/)
    expect(h.denial("team_task", live)).toMatch(/Host tool/)
    expect(h.visible(live)).toEqual(presetTools)
  })

  it("registers bot_feedback as a Host tool for the sessions of the Workspaces the owner chose, hidden from bots", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const desk = h.hostTools.get("bot_feedback")
    expect(desk).toBeDefined()
    const when = (agentId: string) => h.offered("bot_feedback", agentId)
    h.dshWorkspaces.push({
      id: "w1",
      title: "dsh-bots",
      path: "/src/dsh-bots",
      sessionIds: ["dev"],
    })
    h.dshWorkspaces.push({ id: "w2", title: "notes", path: "/src/notes", sessionIds: ["notes"] })
    const dev = await h.announce(h.agent("dev", "standard", "standard"))
    await h.announce(h.agent("notes", "standard", "standard"))
    await h.announce(
      h.agent("kid", "standard", "standard", ["read"], {
        origin: "subagent",
        parentSession: "dev",
      }),
    )
    const panel = feedbackPanels.at(-1) as FeedbackPanel
    const owner = { kind: "owner" }
    await panel.setWorkspaceEnabled(owner, "w1", true)
    expect(when("dev")).toBe(false)
    await panel.setFeatureEnabled(owner, true)
    expect(panel.view(owner).workspaces).toEqual([
      { workspaceId: "w1", title: "dsh-bots", path: "/src/dsh-bots", enabled: true },
      { workspaceId: "w2", title: "notes", path: "/src/notes", enabled: false },
    ])
    expect(when("dev")).toBe(true)
    expect(when("kid")).toBe(true)
    expect(when("notes")).toBe(false)
    expect(when("nobody")).toBe(false)
    expect((await desk?.execute({ action: "list" }, { agent: dev } as never))?.text).toBe(
      "No bot feedback matches (status: open).",
    )
    h.globals.push("bot_feedback")
    h.ctx.emit("tools/change" as never)
    const main = await h.announce(h.agent("m", "bot-a", "bot-a"))
    expect(h.visible(main)).not.toContain("bot_feedback")
    expect(h.denial("bot_feedback", main)).toMatch(/Host tool/)
    h.dshWorkspaces.splice(0, 1)
    h.ctx.emit("domain/changed" as never, { domain: "workspace" } as never)
    await flush()
    expect(when("dev")).toBe(false)
    h.dshWorkspaces.unshift({
      id: "w1",
      title: "dsh-bots",
      path: "/src/dsh-bots",
      sessionIds: ["dev"],
    })
    expect(panel.view(owner).workspaces[0]).toMatchObject({ workspaceId: "w1", enabled: false })
  })

  it("watches only the tool availability sources asked for", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const botService = botOf(h.ctx)
    const watch = Reflect.get(botService, WATCH_TOOL_AVAILABILITY) as WatchToolAvailability
    const calls: string[] = []
    const offRegistry = watch.call(botService, "a", "tok", () => calls.push("registry"), [
      "registry",
    ])
    h.ctx.emit("domain/changed" as never, { domain: "workspace" } as never)
    const panel = feedbackPanels.at(-1) as FeedbackPanel
    const owner = { kind: "owner" }
    await panel.setFeatureEnabled(owner, true)
    expect(calls).toEqual([])
    offRegistry()
    const offFeedback = watch.call(botService, "a", "tok", () => calls.push("feedback"), [
      "feedback",
      "feedback",
    ])
    await panel.setFeatureEnabled(owner, false)
    expect(calls).toEqual(["feedback"])
    offFeedback()
  })

  it("registers Workspace connector tools as Host tools for the Workspaces that turned them on, hidden from bots (real wiring)", async () => {
    const h = await start(new Map([["a", bot()]]), [], {
      before: (harness) => {
        harness.seed("dsh_bot_connections", "connections", "conn-a", connection("conn-a", "ann"))
      },
    })
    await flush()
    const calls: WikiCall[] = []
    const rows = (domain: string, table: string) => [
      ...(h.otherTables.get(`${domain}:${table}`)?.keys() ?? []),
    ]
    botOf(h.ctx).registerConnectionProvider({
      kind: "oauth",
      id: "acme",
      name: "Acme",
      oauth: {
        authorizationEndpoint: "https://oauth.acme.test/authorize",
        tokenEndpoint: "https://oauth.acme.test/token",
        identityScopes: [],
      },
      identify: async () => ({ subject: "ann", email: "ann@acme.test" }),
    })
    botOf(h.ctx).registerConnector(wikiConnector(calls))
    botOf(h.ctx).registerConnector(deskConnector())
    expect([...h.hostTools.keys()].filter((name) => name.includes("_"))).toEqual(
      expect.arrayContaining(["wiki_search", "wiki_edit", "wiki_purge", "wiki_accounts"]),
    )
    expect(h.hostTools.has("wiki_save")).toBe(false)
    expect(h.hostTools.has("desk_look")).toBe(false)
    const search = h.hostTools.get("wiki_search")
    const when = (agentId: string) => h.offered("wiki_search", agentId)
    h.dshWorkspaces.push({ id: "w1", title: "Notes", path: "/src/notes", sessionIds: ["dev"] })
    h.dshWorkspaces.push({ id: "w2", title: "Code", path: "/src/code", sessionIds: [] })
    const dev = await h.announce(h.agent("dev", "standard", "standard"))
    await h.announce(
      h.agent("kid", "standard", "standard", ["read"], {
        origin: "subagent",
        parentSession: "dev",
      }),
    )
    const managed = await h.services.sessionController.create({
      workspaceId: "w1",
      agentPreset: "standard",
    })
    const panel = workspaceConnectorPanels.at(-1) as WorkspaceConnectorPanel
    const owner = { kind: "owner" }
    expect(when("dev")).toBe(false)
    await panel.configure(owner, "w1", "wiki", { enabled: true, values: {} })
    await panel.setGrant(owner, "w1", "conn-a", true)
    await panel.setPermission(owner, "w1", {
      connectorId: "wiki",
      tool: "edit",
      permission: "allow",
      connectionId: "conn-a",
    })
    expect(rows("dsh_bot_connectors", "workspace_permissions")).toEqual(["w1:wiki:edit:conn-a"])
    expect(when("dev")).toBe(true)
    expect(when("kid")).toBe(true)
    expect(when(managed.sessionId)).toBe(true)
    expect(when("m")).toBe(false)
    expect(when("nobody")).toBe(false)
    const signal = new AbortController().signal
    const reply = await search?.execute({ account: "ann@acme.test", query: "x" }, {
      agent: dev,
      signal,
    } as never)
    expect(reply?.text).toBe("search ran")
    expect(calls).toEqual([
      {
        tool: "search",
        subject: "workspace:w1",
        account: "ann@acme.test",
        workspace: "/home/me",
        trigger: "call",
        snapshot: undefined,
      },
    ])
    expect(rows("dsh_bot_connectors", "actions")).toEqual([])
    expect(rows("dsh_bot_notices", "notices")).toEqual([])
    await panel.setPermission(owner, "w1", {
      connectorId: "wiki",
      tool: "edit",
      permission: "ask",
      connectionId: "conn-a",
    })
    h.approvalRequests.length = 0
    const edit = h.hostTools.get("wiki_edit")
    const allowed = await edit?.execute({ account: "ann@acme.test", page: "p" }, {
      agent: dev,
      callId: "call-1",
      signal,
    } as never)
    expect(allowed?.text).toBe("edit ran")
    expect(h.approvalRequests).toEqual([
      {
        agent: dev,
        toolName: "wiki_edit",
        callId: "call-1",
        reason: "Wiki as ann@acme.test: Edit p at revision 7?",
        displayReason: {
          en: "Wiki as ann@acme.test: Edit p at revision 7?",
          ja: "Wiki（ann@acme.test として）: Edit p at revision 7?",
        },
        signal,
      },
    ])
    expect(calls.filter((call) => call.tool === "edit")).toEqual([
      {
        tool: "edit",
        subject: "workspace:w1",
        account: "ann@acme.test",
        workspace: "/home/me",
        trigger: "approval",
        actionId: expect.any(String),
        snapshot: { page: "p", revision: 7 },
      },
    ])
    h.setApprovalOutcome("rejected")
    const refused = await edit?.execute({ account: "ann@acme.test", page: "p" }, {
      agent: dev,
      callId: "call-2",
      signal,
    } as never)
    expect(refused?.text).toBe(
      "wiki_edit did not run: it needs the user's approval, and the user did not give it. Approval prompts may be turned off in this session.",
    )
    expect(calls.filter((call) => call.tool === "edit").length).toBe(1)
    expect(rows("dsh_bot_connectors", "actions")).toEqual([])
    expect(rows("dsh_bot_notices", "notices")).toEqual([])
    expect(rows("dsh_bot_connectors", "workspace_settings")).toEqual(["w1:wiki"])
    expect(rows("dsh_bot_connections", "workspace_grants")).toEqual(["w1:conn-a"])
    h.globals.push("wiki_search")
    h.ctx.emit("tools/change" as never)
    const main = await h.announce(h.agent("m", "bot-a", "bot-a"))
    expect(when("m")).toBe(false)
    expect(h.visible(main)).not.toContain("wiki_search")
    expect(h.denial("wiki_search", main)).toMatch(/Host tool/)
    const mailer = await h.announce(h.agent("m2", "bot-a", "bot-a", ["read", "wiki_search"]))
    expect(h.visible(mailer)).toContain("wiki_search")
    expect(h.denial("wiki_search", mailer)).toBeUndefined()
    h.dshWorkspaces.splice(0, 1)
    h.ctx.emit("domain/changed" as never, { domain: "workspace" } as never)
    await flush()
    expect(when("dev")).toBe(false)
    expect(rows("dsh_bot_connectors", "workspace_settings")).toEqual([])
    expect(rows("dsh_bot_connectors", "workspace_permissions")).toEqual([])
    expect(rows("dsh_bot_connections", "workspace_grants")).toEqual([])
  })

  it("writes a Workspace connector's file through the sandbox and hides the tool when it goes (real wiring)", async () => {
    const spawned: SubprocessSpawnSpec[] = []
    const inputs: Uint8Array[] = []
    const sandbox = {
      async confine(argv: readonly string[]) {
        return {
          argv: ["/usr/bin/bwrap", "--", ...argv],
          enforcement: "full",
          denialSignatures: [],
          runnerFailureRules: [],
        }
      },
    }
    const h = await start(new Map([["a", bot()]]), [], {
      before: (harness) => {
        harness.seed("dsh_bot_connections", "connections", "conn-a", connection("conn-a", "ann"))
        Object.assign(harness.services, {
          fs: {
            resolve: async (path: string, options?: { cwd?: string }) => ({
              path: path.startsWith("/") ? path : `${options?.cwd}/${path}`,
            }),
            processPath: (target: { path: string }) => target.path,
            readBytes: async () => new Uint8Array(),
          },
          sandbox,
          subprocess: {
            terminalEnvironment: async () => ({ platform: "posix" }),
            spawn(spec: SubprocessSpawnSpec) {
              spawned.push(spec)
              const stdin = new Writable({
                write(chunk: Uint8Array, _encoding, callback) {
                  inputs.push(new Uint8Array(chunk))
                  callback()
                },
              })
              return {
                stdin,
                collected: {},
                done: new Promise((resolve) => {
                  stdin.on("finish", () => resolve({ exitCode: 0, signal: null }))
                }),
                terminate() {},
              }
            },
          },
        })
        Object.assign(harness.services.sandboxPolicy, {
          resolve: () => ({ mode: "workspace-write", workspaceRoot: "/home/me" }),
        })
      },
    })
    await flush()
    expect(h.hostTools.has("wiki_save")).toBe(false)
    botOf(h.ctx).registerConnector(wikiConnector([]))
    h.dshWorkspaces.push({ id: "w1", title: "Notes", path: "/src/notes", sessionIds: ["dev"] })
    const dev = await h.announce(h.agent("dev", "standard", "standard"))
    const panel = workspaceConnectorPanels.at(-1) as WorkspaceConnectorPanel
    const owner = { kind: "owner" }
    await panel.configure(owner, "w1", "wiki", { enabled: true, values: {} })
    await panel.setGrant(owner, "w1", "conn-a", true)
    const save = h.hostTools.get("wiki_save")
    const reply = await save?.execute({ account: "ann@acme.test", page: "p" }, {
      agent: dev,
      signal: new AbortController().signal,
    } as never)
    expect(reply?.text).toBe("save ran")
    expect(spawned).toHaveLength(1)
    expect(spawned[0]?.cwd).toBe("/home/me")
    expect(spawned[0]?.argv.slice(0, 2)).toEqual(["/usr/bin/bwrap", "--"])
    expect(spawned[0]?.argv.slice(2)).toEqual(writeFileArgv("/home/me/saved.txt", undefined))
    expect(inputs).toEqual([new Uint8Array([1, 2, 3])])
    await h.serviceFibers.get("sandbox")?.dispose()
    await flush()
    expect(h.hostTools.has("wiki_save")).toBe(false)
    await h.ctx.plugin(fake("sandbox", sandbox))
    await flush()
    expect(h.hostTools.has("wiki_save")).toBe(true)
  })

  it("does not offer a Workspace connector tool that writes files when the host has no sh (real wiring)", async () => {
    const h = await start(new Map([["a", bot()]]), [], {
      before: (harness) => {
        Object.assign(harness.services, {
          sandbox: {
            async confine(argv: readonly string[]) {
              return { argv, enforcement: "full", denialSignatures: [], runnerFailureRules: [] }
            },
          },
          subprocess: {
            terminalEnvironment: async () => ({ platform: "windows" }),
          },
        })
      },
    })
    await flush()
    botOf(h.ctx).registerConnector(wikiConnector([]))
    expect(h.hostTools.has("wiki_search")).toBe(true)
    expect(h.hostTools.has("wiki_save")).toBe(false)
  })

  it("forgets the connector records of Workspaces that are gone at start (real wiring)", async () => {
    const h = await start(new Map([["a", bot()]]), [], {
      before: (harness) => {
        harness.dshWorkspaces.push({ id: "w1", title: "Notes", path: "/src/notes", sessionIds: [] })
        harness.seed("dsh_bot_connectors", "workspace_settings", "w1:wiki", {
          workspaceId: "w1",
          connectorId: "wiki",
          enabled: true,
          values: {},
          updatedAt: 1,
        })
        harness.seed("dsh_bot_connectors", "workspace_settings", "gone:wiki", {
          workspaceId: "gone",
          connectorId: "wiki",
          enabled: true,
          values: {},
          updatedAt: 1,
        })
        harness.seed("dsh_bot_connectors", "workspace_permissions", "gone:wiki:edit", {
          workspaceId: "gone",
          connectorId: "wiki",
          tool: "edit",
          permission: "allow",
          updatedAt: 1,
        })
        harness.seed("dsh_bot_connections", "workspace_grants", "gone:conn-a", {
          workspaceId: "gone",
          connectionId: "conn-a",
          assignedAt: 1,
        })
      },
    })
    await flush()
    const rows = (domain: string, table: string) => [
      ...(h.otherTables.get(`${domain}:${table}`)?.keys() ?? []),
    ]
    expect(rows("dsh_bot_connectors", "workspace_settings")).toEqual(["w1:wiki"])
    expect(rows("dsh_bot_connectors", "workspace_permissions")).toEqual([])
    expect(rows("dsh_bot_connections", "workspace_grants")).toEqual([])
  })

  it("isolates an Agent with own-scope tools without failing its mask", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    const child = h.agent("c1", "standard", "bot-a")
    child.own.push("return_result")
    await h.announce(child)
    expect(h.visible(child)).toEqual(["read", "bash", "return_result"])
    expect(h.denial("return_result", child)).toMatch(/locked down/)
    h.globals.push("late_tool")
    h.ctx.emit("tools/change" as never)
    expect(h.visible(child)).not.toContain("late_tool")
  })

  it("refuses outside overlays that name a path, URL, include row or unlisted package", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx } = await start(rows, ["@deepseek-ai/dsh-tool-todo"])
    await flush()
    const api = botOf(ctx)
    const add = (name: string) => ({ overlay: [{ op: "add" as const, row: { id: "x", name } }] })
    for (const name of [
      "/bots/a/evil.mjs",
      "file:///bots/a/evil.mjs",
      "cordis:include",
      "@deepseek-ai/cordis-plugin-include",
      "@evil/plugin",
    ]) {
      await expect(api.configurePreset("a", add(name))).rejects.toThrow("invalid overlay")
      expect(() => api.previewPreset("a", add(name))).toThrow("invalid overlay")
    }
    expect(rows.get("a")?.overlay).toBeUndefined()
    await expect(
      api.configurePreset("a", add("@deepseek-ai/dsh-tool-todo")),
    ).resolves.toMatchObject({
      ready: true,
    })
    expect(api.previewPreset("a", add("@deepseek-ai/dsh-tool-fs"))).toMatchObject({ ok: true })
  })

  it("retries a registration refused as Duplicate while the old load still releases it", async () => {
    const rows = new Map([["a", bot()]])
    const h = await start(rows)
    await flush()
    h.setReleaseDelay(50)
    await h.fiber.dispose()
    await h.load()
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(h.log).toContain("duplicate bot-a")
    expect(h.presets.has("bot-a")).toBe(true)
  })

  it("never holds a scheduled resume past an unload", async () => {
    const rows = new Map([["a", bot({ template: "never" })]])
    const h = await start(rows)
    h.memberships.set("s9", { botId: "a", createdAt: 1 })
    let resumed = false
    const resolving = h.ctx.waterfall(
      "schedule/resolve-agent" as never,
      "s9" as never,
      (async () => {
        resumed = true
        return "agent"
      }) as never,
    )
    await flush()
    expect(resumed).toBe(false)
    await h.fiber.dispose()
    await resolving
    expect(resumed).toBe(true)
  })

  it("lets a scheduled resume of a bot session wait for the bot's preset", async () => {
    const rows = new Map([["a", bot({ template: "late" })]])
    const h = await start(rows)
    h.memberships.set("s9", { botId: "a", createdAt: 1 })
    let resumed = false
    const resolving = h.ctx.waterfall(
      "schedule/resolve-agent" as never,
      "s9" as never,
      (async () => {
        resumed = true
        return "agent"
      }) as never,
    )
    await flush()
    expect(resumed).toBe(false)
    botOf(h.ctx).registerTemplate({
      id: "late",
      plugins: [{ id: "persona", name: "@deepseek-ai/dsh-persona" }],
    })
    await resolving
    expect(resumed).toBe(true)
    expect(h.presets.has("bot-a")).toBe(true)
    await expect(
      h.ctx.waterfall(
        "schedule/resolve-agent" as never,
        "other" as never,
        (async () => "x") as never,
      ),
    ).resolves.toBe("x")
  })

  it("reports preset changes to subscribers", async () => {
    const rows = new Map([["a", bot()]])
    const { ctx } = await start(rows)
    await flush()
    const changed: string[] = []
    botOf(ctx).onPresetChange((id) => changed.push(id))
    await botOf(ctx).configurePreset("a", { overlay: [{ op: "remove", id: "tool-web" }] })
    expect(changed).toContain("a")
  })

  describe("storage domains", () => {
    it("reloads right after a write that was still pending, without already-open", async () => {
      const rows = new Map([["a", bot()]])
      const h = await start(rows)
      await flush()
      const held = h.storage.holdWrite("dsh_bots", "bots")
      const configured = botOf(h.ctx).configurePreset("a", {
        overlay: [{ op: "remove", id: "tool-web" }],
      })
      await held.reached
      const restarted = h.fiber.restart()
      await flush()
      held.release()
      await restarted
      await Promise.allSettled([configured])
      expect(h.storage.log.filter((entry) => entry.startsWith("already-open"))).toEqual([])
      expect(rows.get("a")?.overlay).toEqual([{ op: "remove", id: "tool-web" }])
      expect(botOf(h.ctx).botIds()).toEqual(["a"])
    })

    it("stores a change that waited in a store's queue behind a pending write when it reloads", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const panel = mainPanels.at(-1)
      if (panel === undefined) throw new Error("no Main Remote")
      const defaults = panel.defaults()
      const held = h.storage.holdWrite("dsh_bot_mains", "settings")
      const first = panel.setDefaults({ ...defaults, quietMinutes: 21 })
      await held.reached
      const second = panel.setDefaults({ ...defaults, quietMinutes: 22 })
      const restarted = h.fiber.restart()
      await flush()
      held.release()
      await restarted
      await first
      await second
      expect(h.storage.log.filter((entry) => entry.startsWith("already-open"))).toEqual([])
      expect(h.otherTables.get("dsh_bot_mains:settings")?.get("defaults")).toMatchObject({
        quietMinutes: 22,
      })
    })

    it("waits for its domains to close when its fiber is disposed", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const held = h.storage.holdClose("dsh_bots")
      let disposed = false
      const disposing = h.fiber.dispose().then(() => {
        disposed = true
      })
      await flush()
      expect(disposed).toBe(false)
      held.release()
      await disposing
      expect(h.storage.reserved()).toEqual([])
    })

    it("reopens the channels domain when credentials come back while a channel write is pending", async () => {
      const h = await start(new Map([["a", bot()]]), [], {
        before: (harness) =>
          harness.seed("dsh_bot_channels", "channels", "gone/x", {
            botId: "gone",
            channelId: "x",
            enabled: false,
            values: {},
            secrets: [],
            updatedAt: 1,
          }),
      })
      await flush()
      const credentials = fake("credentials", {
        readRecord: async () => undefined,
        modifyRecord: async () => undefined,
        deleteRecord: async () => {},
        listRecords: async () => [],
      })
      const held = h.storage.holdWrite("dsh_bot_channels", "channels")
      const provided = h.ctx.plugin(credentials)
      await provided
      await held.reached
      const loaded = channelRemotes.length
      const withdrawn = provided.dispose()
      setTimeout(held.release, 30)
      await withdrawn
      await h.ctx.plugin(credentials)
      await vi.waitFor(() => expect(channelRemotes.length).toBe(loaded + 1), { timeout: 2_000 })
      expect(h.storage.log.filter((entry) => entry.startsWith("already-open"))).toEqual([])
    })
  })

  it("unregisters every bot preset on unload", async () => {
    const rows = new Map([["a", bot()]])
    const { fiber, presets } = await start(rows)
    await flush()
    expect(presets.size).toBe(1)
    await fiber.dispose()
    await flush()
    expect(presets.size).toBe(0)
  })

  describe("working directories (working-directory/access)", () => {
    const access = (
      h: Awaited<ReturnType<typeof start>>,
      agent: FakeAgent,
      path: string | null,
      signal = new AbortController().signal,
    ) => {
      let passed = false
      const result = h.ctx.waterfall(
        "working-directory/access" as never,
        { agent, path, signal } as never,
        (async () => {
          passed = true
          return "host-checked"
        }) as never,
      ) as unknown as Promise<string>
      return result.then((value) => ({ value, passed }))
    }

    it("answers a bot Agent from its environment without calling next(); others go to next()", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const live = await h.announce(h.agent("s1", "bot-a", "bot-a"))
      await expect(access(h, live, null)).resolves.toEqual({
        value: "/home/bot/workspace",
        passed: false,
      })
      const workspace = await h.announce(h.agent("w1", "standard", "standard"))
      await expect(access(h, workspace, null)).resolves.toEqual({
        value: "host-checked",
        passed: true,
      })
      await h.services.agentPresets.select(workspace, "bot-a")
      await expect(access(h, workspace, null)).resolves.toMatchObject({ passed: true })
    })

    it("moves a bot session from a legacy Host directory to the environment's workspace once", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const legacy = await h.announce(
        h.agent("s1", "bot-a", "bot-a", undefined, { cwd: "/home/u/.dsh/bots/a" }),
      )
      await expect(access(h, legacy, null)).resolves.toEqual({
        value: "/home/bot/workspace",
        passed: false,
      })
      expect(directoryChanges(legacy)).toEqual([
        { type: "workspace-root/change", data: { cwd: "/home/bot/workspace" } },
      ])
      expect(legacy.injected).toHaveLength(1)
      await access(h, legacy, null)
      expect(directoryChanges(legacy)).toHaveLength(1)
    })

    it("changes a bot Agent's directory inside its environment, refusing one it lacks", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const live = await h.announce(h.agent("s1", "bot-a", "bot-a"))
      await expect(access(h, live, "sub")).resolves.toEqual({
        value: "/home/bot/workspace/sub",
        passed: false,
      })
      expect(h.services.workingDirectory.get(live.session)).toBe("/home/bot/workspace/sub")
      await expect(access(h, live, "/etc")).rejects.toThrow("does not exist")
    })

    it("commits nothing after an abort or on an Agent whose scope is tearing down", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const live = await h.announce(h.agent("s1", "bot-a", "bot-a"))
      const aborted = new AbortController()
      aborted.abort(new Error("stop"))
      await expect(access(h, live, "sub", aborted.signal)).rejects.toThrow("stop")
      live.ctx.fiber.inactive = true
      await expect(access(h, live, "sub")).rejects.toThrow("inactive")
      expect(directoryChanges(live)).toEqual([])
      expect(live.injected).toEqual([])
    })

    it("uses no environment for a bot session's Agent on another bot's preset", async () => {
      const h = await start(
        new Map([
          ["a", bot()],
          ["b", bot({ name: "B", mainSessionId: "mb" })],
        ]),
      )
      await flush()
      await h.announce(h.agent("s1", "bot-a", "bot-a"))
      const child = await h.announce(
        h.agent("c1", "bot-b", "bot-b", undefined, {
          parentSession: "s1",
          origin: "subagent",
          cwd: "/nowhere",
        }),
      )
      await expect(access(h, child, null)).resolves.toEqual({ value: "/nowhere", passed: false })
      expect(directoryChanges(child)).toEqual([])
      await expect(access(h, child, "sub")).rejects.toThrow('does not run bot "a"\'s preset')
    })

    it("checks an uncomposed subagent with its parent's environment", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      await h.announce(h.agent("s1", "bot-a", "bot-a"))
      const child = h.agent("c1", undefined, "bot-a", [], {
        parentSession: "s1",
        origin: "subagent",
      })
      await expect(access(h, child, "/home/bot/workspace")).resolves.toEqual({
        value: "/home/bot/workspace",
        passed: false,
      })
    })
  })

  describe("bot sessions by identity", () => {
    it("records a fork of a bot session as the bot's, but not a subagent or a Workspace session", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      await h.announce(h.agent("f1", "bot-a", "bot-a"))
      await h.announce(
        h.agent("c1", "bot-a", "bot-a", undefined, { parentSession: "f1", origin: "subagent" }),
      )
      await h.announce(h.agent("w1", "standard", "standard"))
      await flush()
      expect([...h.memberships.keys()]).toEqual(["f1"])
      expect(h.listed("a")?.sessionIds).toEqual(["f1"])
    })

    it("locks down a subagent that named another bot's preset", async () => {
      const rows = new Map([
        ["a", bot()],
        ["b", bot({ name: "B", mainSessionId: "mb" })],
      ])
      const h = await start(rows)
      await flush()
      await h.announce(h.agent("s1", "bot-a", "bot-a"))
      const child = await h.announce(
        h.agent("c1", "bot-b", "bot-b", undefined, { parentSession: "s1", origin: "subagent" }),
      )
      expect(h.denial("read", child)).toMatch(/locked down/)
    })

    it("locks down a Workspace Agent's subagent on a bot's preset, never treating it as the bot's", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      await h.announce(h.agent("w1", "standard", "standard"))
      const child = await h.announce(
        h.agent("c1", "bot-a", "bot-a", undefined, { parentSession: "w1", origin: "subagent" }),
      )
      expect(h.denial("read", child)).toMatch(/outside that bot's sessions/)
      expect(h.visible(child)).toEqual(["read", "bash"])
      let passed = false
      await h.ctx.waterfall(
        "working-directory/access" as never,
        { agent: child, path: null, signal: new AbortController().signal } as never,
        (async () => {
          passed = true
          return "host-checked"
        }) as never,
      )
      expect(passed).toBe(true)
      expect(h.memberships.has("c1")).toBe(false)
    })

    it("locks down a resumed subagent whose parent is not live, unless bot-core recorded it", async () => {
      const h = await start(new Map([["a", bot()]]))
      await flush()
      const orphan = await h.announce(
        h.agent("c1", "bot-a", "bot-a", undefined, { parentSession: "gone", origin: "subagent" }),
      )
      expect(h.denial("read", orphan)).toMatch(/cannot be verified/)
      let passed = false
      const ensure = (path: string | null) =>
        h.ctx.waterfall(
          "working-directory/access" as never,
          { agent: orphan, path, signal: new AbortController().signal } as never,
          (async () => {
            passed = true
            return "host-checked"
          }) as never,
        ) as unknown as Promise<string>
      await expect(ensure(null)).resolves.toBe("/home/bot/workspace")
      await expect(ensure("sub")).rejects.toThrow("cannot change")
      expect(passed).toBe(false)
      const fork = await h.announce(h.agent("f1", "bot-a", "bot-a"))
      await flush()
      expect(h.memberships.has("f1")).toBe(true)
      expect(h.denial("read", fork)).toBeUndefined()
    })

    it("migrates a version 1 bot: its Workspace's sessions become its own, the Workspace goes", async () => {
      const rows = new Map([
        ["a", bot({ path: "/home/u/.dsh/bots/a", workspaceId: "ws-a", mainSessionId: "m" })],
      ])
      const ctx = new Context()
      const h = host(rows, ctx)
      h.workspaces.set("ws-a", ["m", "s1"])
      for (const [name, body] of Object.entries(h.services)) await ctx.plugin(fake(name, body))
      await ctx.plugin(core, { greeting: "hi", allowedPlugins: [] })
      await flush()
      expect([...h.memberships.keys()]).toEqual(["m", "s1"])
      expect(h.log).toContain("delete workspace ws-a")
      expect(rows.get("a")).not.toHaveProperty("workspaceId")
      expect(rows.get("a")).not.toHaveProperty("path")
    })
  })

  describe("bot environment", () => {
    it("registers no bot preset without an environment, and refuses to create a bot", async () => {
      const rows = new Map([["a", bot()]])
      const h = await start(rows, [], { environment: false })
      await flush()
      expect(h.presets.size).toBe(0)
      expect(botOf(h.ctx).presetOf("a")).toMatchObject({ ready: false, pending: true })
      await expect(
        h.backend().lifecycle.create({
          name: "New",
          avatar,
          workstation: false,
          language: "en",
          timezone: "Asia/Tokyo",
          channels: [],
        }),
      ).rejects.toThrow("no bot environment")
      expect(rows.size).toBe(1)
      botOf(h.ctx).registerEnvironment(h.env.environment)
      await flush()
      expect(h.env.ensured).toEqual(["a"])
      expect(botOf(h.ctx).presetOf("a")).toMatchObject({ ready: true })
      expect(h.presets.get("bot-a")?.plugins).toEqual([
        expect.objectContaining({
          id: "bot-environment",
          isolate: expect.objectContaining({ fs: true, shell: true, ptcRuntime: true }),
          config: expect.arrayContaining([{ id: "env-fs", name: "@x/fs", config: { bot: "a" } }]),
        }),
      ])
      const group = h.presets.get("bot-a")?.plugins[0] as { config?: { id: string }[] } | undefined
      expect(group?.config?.[0]?.id).toBe("env-fs")
    })

    it("accepts a new bot at once, shows its steps, and starts its Main once its environment is ready", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      h.env.state.hold = true
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      expect(rows.get(id)?.mainSessionId).toBeUndefined()
      await flush()
      expect(h.env.ensured).toEqual([id])
      expect(h.snapshot().bots).toEqual([])
      expect(botOf(h.ctx).bots()).toEqual([])
      expect(botOf(h.ctx).botIds()).toEqual([id])
      expect(h.pending(id)).toMatchObject({
        name: "New",
        avatar,
        operation: { kind: "create", phase: "queued" },
        startedAt: expect.any(Number),
        sessionIds: [],
      })
      h.env.report(id, "creating")
      expect(h.pending(id)?.operation).toEqual({ kind: "create", phase: "creating" })
      h.env.report(id, "connecting")
      expect(h.pending(id)?.operation).toEqual({ kind: "create", phase: "connecting" })
      expect(h.log).toEqual([])
      h.env.release(id)
      const view = await vi.waitFor(() => {
        const found = h.listed(id)
        if (found === undefined) throw new Error("not listed")
        return found
      })
      await flush()
      expect(h.pending(id)).toBeUndefined()
      expect(h.log).toEqual([
        `register bot-${id}`,
        `create /home/bot/workspace bot-${id} model=m`,
        `mount bot-${id} registered=true`,
        "followup",
      ])
      expect(view.mainSessionId).toBe(rows.get(id)?.mainSessionId)
      expect(rows.get(id)?.mainOnBotPreset).toBe(true)
    })

    it("makes a new bot's spec within the Host's capacity, and refuses one the Host cannot give", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      const small: BotEnvironmentCapacity = {
        cpus: { min: 1, max: 2, step: 1 },
        memoryMiB: { min: 1024, max: 3072, step: 512 },
        diskGiB: { min: 10, max: 15, step: 1, growOnly: true },
      }
      h.env.state.allowance = { status: "ready", capacity: small }
      botOf(h.ctx).registerConnector({
        id: "desk",
        name: "Desk",
        subjects: ["bot"],
        sessions: "bot",
        creationOption: "workstation",
        minimumSpec: { memoryMiB: 4096 },
        tools: [
          {
            name: "noop",
            description: "Nothing.",
            parameters: {},
            permission: "allow",
            preview: () => ({ title: "Nothing?", fields: [] }),
            async execute() {
              return {}
            },
          },
        ],
      })
      const input = { name: "Small", avatar, language: "en", timezone: "Asia/Tokyo", channels: [] }
      await expect(h.backend().lifecycle.create({ ...input, workstation: true })).rejects.toThrow(
        "Desk needs 4 GiB of memory, but this Host can give a bot's VM at most 3 GiB",
      )
      expect(rows.size).toBe(0)
      const id = await h.backend().lifecycle.create({ ...input, workstation: false })
      await vi.waitFor(() =>
        expect(h.env.targets.find((target) => target.id === id)?.spec).toEqual({
          cpus: 2,
          memoryMiB: 3072,
          diskGiB: 15,
        }),
      )
      h.env.state.allowance = {
        status: "ready",
        capacity: { ...small, memoryMiB: { min: 1024, max: 512, step: 512 } },
      }
      await expect(h.backend().lifecycle.create({ ...input, workstation: false })).rejects.toThrow(
        "this Host cannot give a bot's VM the 1 GiB of memory it needs at least (at most 512 MiB)",
      )
      expect(rows.size).toBe(1)
      const full =
        'the Incus project "bots" already has 3 VMs, as many as its limits.virtual-machines allows'
      h.env.state.allowance = { status: "full", reason: full }
      await expect(h.backend().lifecycle.create({ ...input, workstation: false })).rejects.toThrow(
        full,
      )
      expect(rows.size).toBe(1)
    })

    it("applies a saved spec at once, and refuses a spec or a connector the other does not allow", async () => {
      const h = await start(new Map())
      const view = await h.created()
      expect(h.env.targets.map((target) => target.spec)).toEqual([DEFAULT_BOT_ENVIRONMENT_SPEC])
      const panel = environmentPanels.at(-1)
      if (panel === undefined) throw new Error("no botEnvironment Remote")
      await panel.refresh(view.id)
      expect(panel.view(view.id)).toMatchObject({
        spec: DEFAULT_BOT_ENVIRONMENT_SPEC,
        capacity: { status: "ready", capacity: TEST_CAPACITY },
        needs: [],
        application: { state: "applied" },
      })
      botOf(h.ctx).registerConnector({
        id: "big",
        name: "Big",
        subjects: ["bot"],
        sessions: "bot",
        minimumSpec: { memoryMiB: 8192 },
        tools: [
          {
            name: "noop",
            description: "Nothing.",
            parameters: {},
            permission: "allow",
            preview: () => ({ title: "Nothing?", fields: [] }),
            async execute() {
              return {}
            },
          },
        ],
      })
      await expect(
        botOf(h.ctx).configureConnector(view.id, "big", { enabled: true, values: {} }),
      ).rejects.toThrow("Big needs 8 GiB of memory or more")
      h.env.state.hold = true
      const larger = { ...DEFAULT_BOT_ENVIRONMENT_SPEC, memoryMiB: 8192, diskGiB: 30 }
      await panel.configure(view.id, larger)
      await flush()
      expect(h.env.targets.at(-1)?.spec).toEqual(larger)
      expect(panel.view(view.id).application.state).toBe("applying")
      h.env.release(view.id)
      await vi.waitFor(() => expect(panel.view(view.id).application).toEqual({ state: "applied" }))
      await botOf(h.ctx).configureConnector(view.id, "big", { enabled: true, values: {} })
      expect(panel.view(view.id).needs).toEqual([
        { connector: "Big", minimum: { memoryMiB: 8192 } },
      ])
      await expect(panel.configure(view.id, { ...larger, memoryMiB: 6144 })).rejects.toThrow(
        "Big needs 8 GiB of memory or more",
      )
      await expect(panel.configure(view.id, { ...larger, diskGiB: 20 })).rejects.toThrow(
        "the workspace disk cannot be made smaller than 30 GiB",
      )
      await expect(panel.configure(view.id, { ...larger, cpus: 64 })).rejects.toThrow(
        "CPUs must be from 1 CPU to 8 CPUs",
      )
      await expect(panel.configure(view.id, { ...larger, extra: 1 })).rejects.toThrow(
        "unknown keys",
      )
      expect(h.env.targets.at(-1)?.spec).toEqual(larger)
      const full =
        'the Incus project "bots" already has 3 VMs, as many as its limits.virtual-machines allows'
      h.env.state.allowance = { status: "full", reason: full }
      await panel.refresh(view.id)
      expect(panel.view(view.id).capacity).toEqual({ status: "full", reason: full })
      await expect(panel.configure(view.id, { ...larger, cpus: 2 })).rejects.toThrow(full)
      expect(h.env.targets.at(-1)?.spec).toEqual(larger)
    })

    it("shows a ready bot's VM being updated, then its notices, and asks the environment to create it again", async () => {
      const h = await start(new Map())
      const view = await h.created()
      const panel = environmentPanels.at(-1)
      if (panel === undefined) throw new Error("no botEnvironment Remote")
      expect(panel.view(view.id).notices).toEqual([])
      h.env.state.hold = true
      h.env.changed(view.id)
      await flush()
      h.env.report(view.id, "connecting")
      expect(panel.view(view.id).application).toEqual({ state: "applied" })
      h.env.report(view.id, "updating")
      expect(panel.view(view.id).application).toEqual({ state: "applying", phase: "updating" })
      h.env.release(view.id)
      await vi.waitFor(() => expect(panel.view(view.id).application).toEqual({ state: "applied" }))
      const stale = { kind: "stale-image", image: "000000000000", current: "111111111111" } as const
      h.env.state.notices.set(view.id, [stale])
      expect(panel.view(view.id).notices).toEqual([stale])
      h.env.state.hold = false
      const before = h.env.targets.length
      expect(panel.rebuild(view.id).botId).toBe(view.id)
      await flush()
      expect(h.env.rebuilt).toEqual([view.id])
      expect(h.env.targets.length).toBe(before + 1)
      expect(() => panel.rebuild("nobody")).toThrow('bot "nobody" does not exist')
    })

    it("ensures a bot whose ensure failed again at once when its spec is saved, not after the backoff", async () => {
      const h = await start(new Map())
      const view = await h.created()
      const panel = environmentPanels.at(-1)
      if (panel === undefined) throw new Error("no botEnvironment Remote")
      h.env.state.hold = true
      h.env.changed(view.id)
      await flush()
      h.env.release(view.id, new Error("Incus refused: project limits.memory exceeded"))
      await vi.waitFor(() => expect(panel.view(view.id).application.state).toBe("failed"))
      h.env.changed(view.id)
      await flush()
      expect(panel.view(view.id).application.state).toBe("failed")
      h.env.report(view.id, "updating")
      expect(panel.view(view.id).application).toEqual({ state: "applying", phase: "updating" })
      h.env.release(view.id, new Error("Incus refused: project limits.memory exceeded"))
      await vi.waitFor(() => expect(panel.view(view.id).application.state).toBe("failed"))
      const before = h.env.targets.length
      await panel.configure(view.id, { ...DEFAULT_BOT_ENVIRONMENT_SPEC, memoryMiB: 4096 })
      await flush()
      expect(h.env.targets.length).toBe(before + 1)
      expect(h.env.targets.at(-1)?.spec.memoryMiB).toBe(4096)
      h.env.state.hold = false
      h.env.release(view.id)
      await vi.waitFor(() => expect(panel.view(view.id).application).toEqual({ state: "applied" }))
    })

    it("gives a bot stored before specs what its environment runs with, without ensuring it again", async () => {
      const h = await start(new Map([["a", bot()]]), [], { environment: false })
      const kept = { cpus: 2, memoryMiB: 4096, diskGiB: 10 }
      h.env.state.inspected.set("a", kept)
      botOf(h.ctx).registerEnvironment(h.env.environment)
      await flush()
      expect(h.env.inspections).toEqual(["a"])
      expect(h.env.targets.map((target) => target.spec)).toEqual([kept])
      const panel = environmentPanels.at(-1)
      expect(panel?.view("a")).toMatchObject({ spec: kept, application: { state: "applied" } })
      h.env.changed("a")
      await flush()
      expect(h.env.inspections).toEqual(["a"])
      expect(h.env.targets.map((target) => target.spec)).toEqual([kept, kept])
    })

    it("creates a bot with the workstation option on the default spec, its option's connectors enabled", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      const connector = (id: string, workstation: boolean, memoryMiB: number) => ({
        id,
        name: id,
        subjects: ["bot"] as const,
        sessions: "bot" as const,
        minimumSpec: { memoryMiB },
        ...(workstation ? { creationOption: "workstation" as const } : {}),
        preparation: {
          async prepare() {},
        },
        tools: [
          {
            name: "noop",
            description: "Nothing.",
            parameters: {},
            permission: "allow" as const,
            preview: () => ({ title: "Nothing?", fields: [] }),
            async execute() {
              return {}
            },
          },
        ],
      })
      expect(await h.backend().creationOptions()).toEqual({
        options: [],
        capacity: { status: "ready", capacity: TEST_CAPACITY },
      })
      await expect(
        h.backend().lifecycle.create({
          name: "New",
          avatar,
          workstation: true,
          language: "en",
          timezone: "Asia/Tokyo",
          channels: [],
        }),
      ).rejects.toThrow("no registered connector offers the workstation option")
      expect(rows.size).toBe(0)
      botOf(h.ctx).registerConnector(connector("big", true, 4096))
      botOf(h.ctx).registerConnector(connector("other", false, 8192))
      expect((await h.backend().creationOptions()).options).toEqual([
        { option: "workstation", needs: [{ connector: "big", minimum: { memoryMiB: 4096 } }] },
      ])
      h.env.state.hold = true
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: true,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      await flush()
      expect(h.env.targets.map((target) => target.spec)).toEqual([DEFAULT_BOT_ENVIRONMENT_SPEC])
      const states = () => botOf(h.ctx).connectorStates(id)
      expect(states().map((view) => [view.connector.id, view.enabled])).toEqual([
        ["big", true],
        ["other", false],
      ])
      expect(states()[1]?.readiness).toEqual({ state: "disabled" })
      h.env.state.hold = false
      h.env.release(id)
      await flush()
      expect(states()[0]?.readiness.state).not.toBe("disabled")
      expect(h.env.targets).toHaveLength(1)
      const plain = await h.backend().lifecycle.create({
        name: "Plain",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      expect(
        botOf(h.ctx)
          .connectorStates(plain)
          .map((view) => view.enabled),
      ).toEqual([false, false])
    })

    it("stops a creation whose environment fails at the step it reached, holds it, and retries it", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      h.env.state.hold = true
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      await flush()
      h.env.report(id, "booting")
      h.env.release(id, new Error("image missing"))
      await flush()
      expect(h.pending(id)).toMatchObject({
        operation: { kind: "create", phase: "booting" },
        failure: { message: expect.stringContaining("image missing"), at: expect.any(Number) },
      })
      expect(rows.get(id)?.creationFailure).toMatchObject({ phase: "booting" })
      h.env.changed(id)
      await flush()
      expect(h.env.ensured).toEqual([id])
      await expect(h.backend().lifecycle.retryCreate("zz")).rejects.toThrow("does not exist")
      await h.backend().lifecycle.retryCreate(id)
      expect(h.pending(id)?.failure).toBeUndefined()
      expect(h.pending(id)?.operation).toEqual({ kind: "create", phase: "queued" })
      await flush()
      expect(h.env.ensured).toEqual([id, id])
      h.env.release(id)
      await vi.waitFor(() => expect(h.listed(id)?.mainSessionId).toBeDefined())
    })

    it("stops a creation whose Main cannot start, and starts it on a retry", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      const agents = h.ctx.get("agents") as unknown as typeof h.services.agents
      const create = agents.create
      let refuse = true
      agents.create = async (options) => {
        if (refuse) throw new Error("agent refused")
        return create(options)
      }
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      await vi.waitFor(() => expect(h.pending(id)?.failure).toBeDefined())
      expect(h.pending(id)).toMatchObject({
        operation: { kind: "create", phase: "starting-main" },
        failure: { message: expect.stringContaining("agent refused") },
      })
      refuse = false
      await h.backend().lifecycle.retryCreate(id)
      await vi.waitFor(() => expect(h.listed(id)).toBeDefined())
    })

    it("keeps a failed creation failed across a restart, without preparing it", async () => {
      const failed = bot({
        name: "Broken",
        mainSessionId: undefined,
        mainOnBotPreset: undefined,
        creationFailure: { phase: "creating", message: "quota exceeded", at: 5 },
      })
      const rows = new Map<string, BotRecord>([["x", failed]])
      const h = await start(rows)
      await flush()
      expect(h.env.ensured).toEqual([])
      expect(h.pending("x")).toMatchObject({
        name: "Broken",
        operation: { kind: "create", phase: "creating" },
        failure: { message: "quota exceeded", at: 5 },
      })
    })

    it("continues a creation stored before a restart", async () => {
      const rows = new Map<string, BotRecord>([
        ["x", bot({ name: "Half", mainSessionId: undefined, mainOnBotPreset: undefined })],
      ])
      const h = await start(rows)
      await vi.waitFor(() => expect(h.listed("x")?.mainSessionId).toBeDefined())
      expect(h.env.ensured).toEqual(["x"])
    })

    it("keeps a new bot queued while its environment goes away, and creates it with the next one", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], { environment: false })
      const unregister = botOf(h.ctx).registerEnvironment(h.env.environment)
      h.env.state.hold = true
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      await flush()
      unregister()
      await flush()
      expect(rows.size).toBe(1)
      expect(h.pending(id)).toMatchObject({ operation: { phase: "queued" } })
      expect(h.pending(id)?.failure).toBeUndefined()
      h.env.state.hold = false
      botOf(h.ctx).registerEnvironment(h.env.environment)
      await vi.waitFor(() => expect(h.listed(id)).toBeDefined())
    })

    it("discards a creation like a deleted bot: listed as removing until its environment is gone", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      h.env.state.hold = true
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      await flush()
      let finish: () => void = () => {}
      h.env.environment.remove = (botId) =>
        new Promise((resolve) => {
          h.env.removed.push(botId)
          finish = resolve
        })
      await h.backend().lifecycle.discardCreate(id)
      expect(rows.size).toBe(0)
      expect(h.pending(id)).toMatchObject({ operation: { kind: "remove" } })
      await flush()
      expect(h.env.signals[0]?.aborted).toBe(true)
      expect(h.env.removed).toEqual([id])
      expect(h.pending(id)).toMatchObject({ operation: { kind: "remove" } })
      finish()
      await flush()
      expect(h.pending(id)).toBeUndefined()
      expect(h.snapshot()).toEqual({ bots: [], pending: [], preparingSessionIds: [] })
    })

    it("aborts an in-flight creation on unload and keeps it stored", async () => {
      const rows = new Map<string, BotRecord>()
      const h = await start(rows, [], {})
      h.env.state.hold = true
      const id = await h.backend().lifecycle.create({
        name: "New",
        avatar,
        workstation: false,
        language: "en",
        timezone: "Asia/Tokyo",
        channels: [],
      })
      await flush()
      await h.fiber.dispose()
      expect(h.env.signals[0]?.aborted).toBe(true)
      expect(rows.get(id)?.creationFailure).toBeUndefined()
    })

    it("unregisters a deleted bot's preset, then removes its environment", async () => {
      const rows = new Map([["a", bot()]])
      const h = await start(rows)
      await flush()
      expect(h.presets.has("bot-a")).toBe(true)
      let registeredAtRemoval: boolean | undefined
      h.env.environment.remove = async (botId) => {
        registeredAtRemoval = h.presets.has(`bot-${botId}`)
        h.env.removed.push(botId)
      }
      await h.backend().lifecycle.remove("a")
      await flush()
      expect(h.env.removed).toEqual(["a"])
      expect(registeredAtRemoval).toBe(false)
      expect(h.pending("a")).toBeUndefined()
    })

    it("accepts a removal at once and lists the bot as removing until its sessions and environment are gone", async () => {
      const h = await start(new Map())
      const created = await h.created()
      let archive: () => void = () => {}
      ;(
        h.ctx.get("workspaceRegistry") as unknown as typeof h.services.workspaceRegistry
      ).archiveSession = () =>
        new Promise<void>((resolve) => {
          archive = resolve
        })
      await expect(h.backend().lifecycle.remove(created.mainSessionId)).rejects.toThrow(
        "does not exist",
      )
      await h.backend().lifecycle.remove(created.id)
      expect(h.listed(created.id)).toBeUndefined()
      expect(h.pending(created.id)).toMatchObject({
        name: "New",
        operation: { kind: "remove" },
        sessionIds: [created.mainSessionId],
      })
      await flush()
      expect(h.env.removed).toEqual([created.id])
      expect(h.pending(created.id)).toBeDefined()
      archive()
      await flush()
      expect(h.pending(created.id)).toBeUndefined()
    })

    it("shows a failed removal until it is retried, or dismissed", async () => {
      const h = await start(new Map())
      const first = await h.created("First")
      const second = await h.created("Second")
      let failing = true
      h.env.environment.remove = async (botId) => {
        if (failing) throw new Error("incus busy")
        h.env.removed.push(botId)
      }
      await h.backend().lifecycle.remove(first.id)
      await h.backend().lifecycle.remove(second.id)
      await flush()
      for (const id of [first.id, second.id]) {
        expect(h.pending(id)).toMatchObject({
          operation: { kind: "remove" },
          failure: { message: expect.stringContaining("incus busy") },
        })
      }
      failing = false
      await h.backend().lifecycle.retryRemove(first.id)
      await flush()
      expect(h.pending(first.id)).toBeUndefined()
      expect(h.env.removed).toEqual([first.id])
      await h.backend().lifecycle.dismissRemove(second.id)
      expect(h.pending(second.id)).toBeUndefined()
      await expect(h.backend().lifecycle.dismissRemove(second.id)).rejects.toThrow(
        "not being removed",
      )
    })

    it("shows a removal whose sessions could not be archived, and archives them on a retry", async () => {
      const h = await start(new Map())
      const created = await h.created()
      let refuse = true
      const archived: string[] = []
      ;(
        h.ctx.get("workspaceRegistry") as unknown as typeof h.services.workspaceRegistry
      ).archiveSession = async (id: string) => {
        if (refuse) throw new Error("session busy")
        archived.push(id)
      }
      await h.backend().lifecycle.remove(created.id)
      await flush()
      expect(h.pending(created.id)?.failure?.message).toContain("session busy")
      expect(h.memberships.has(created.mainSessionId)).toBe(true)
      refuse = false
      await h.backend().lifecycle.retryRemove(created.id)
      await flush()
      expect(archived).toEqual([created.mainSessionId])
      expect(h.memberships.size).toBe(0)
      expect(h.pending(created.id)).toBeUndefined()
    })

    it("records a bot's sessions itself and archives them all when the bot is deleted", async () => {
      const h = await start(new Map())
      const created = await h.created()
      const { sessionId } = await botOf(h.ctx).createSession(created.id)
      expect(h.listed(created.id)?.sessionIds).toEqual([sessionId])
      expect(h.memberships.get(created.mainSessionId)).toMatchObject({ botId: created.id })
      await h.backend().lifecycle.remove(created.id)
      await flush()
      expect(h.log).toContain(`archive ${created.mainSessionId}`)
      expect(h.log).toContain(`archive ${sessionId}`)
      expect(h.memberships.size).toBe(0)
    })

    it("greets only in Main: a New session from the browser and Bot.createSession's stay blank", async () => {
      followups.length = 0
      const h = await start(new Map())
      const created = await h.created()
      await flush()
      expect(followups).toEqual([
        { sessionId: created.mainSessionId, text: "hi New", summary: "New: Main session started" },
      ])
      const starter = starters.at(-1)
      if (starter === undefined) throw new Error("no remote")
      await starter(created.id)
      await botOf(h.ctx).createSession(created.id)
      await flush()
      expect(followups).toHaveLength(1)
      expect(h.snapshot().preparingSessionIds).toEqual([])
    })

    it("lists a New session as being prepared until its environment answers", async () => {
      const h = await start(new Map())
      const created = await h.created()
      await flush()
      h.vmDirs.delete("/home/bot/workspace")
      const starter = starters.at(-1)
      if (starter === undefined) throw new Error("no remote")
      const { sessionId } = await starter(created.id)
      await flush()
      expect(h.snapshot().preparingSessionIds).toEqual([sessionId])
      h.vmDirs.add("/home/bot/workspace")
      await vi.waitFor(() => expect(h.snapshot().preparingSessionIds).toEqual([]), {
        timeout: 5_000,
        interval: 50,
      })
    })

    it("holds the greeting until the bot's environment answers", async () => {
      followups.length = 0
      const h = await start(new Map())
      h.vmDirs.delete("/home/bot/workspace")
      const created = await h.created()
      await flush()
      expect(followups).toEqual([])
      expect(h.snapshot().preparingSessionIds).toEqual([created.mainSessionId])
      h.vmDirs.add("/home/bot/workspace")
      await vi.waitFor(() => expect(followups).toHaveLength(1), { timeout: 5_000, interval: 50 })
      expect(followups[0]?.sessionId).toBe(created.mainSessionId)
      await vi.waitFor(() => expect(h.snapshot().preparingSessionIds).toEqual([]))
    })

    it("fails closed when the environment is unregistered, and recovers on the next one", async () => {
      const rows = new Map([["a", bot()]])
      const h = await start(rows, [], { environment: false })
      const unregister = botOf(h.ctx).registerEnvironment(h.env.environment)
      await flush()
      expect(h.presets.has("bot-a")).toBe(true)
      unregister()
      await flush()
      expect(h.presets.size).toBe(0)
      expect(botOf(h.ctx).presetOf("a")).toMatchObject({ ready: false })
      expect(botOf(h.ctx).environment()).toBeUndefined()
      await expect(botOf(h.ctx).createSession("a")).rejects.toThrow("not ready")
      botOf(h.ctx).registerEnvironment(h.env.environment)
      await flush()
      expect(h.presets.has("bot-a")).toBe(true)
    })

    it("aborts an in-flight ensure on unload", async () => {
      const rows = new Map([["a", bot()]])
      const h = await start(rows, [], { environment: false })
      h.env.state.hold = true
      botOf(h.ctx).registerEnvironment(h.env.environment)
      await flush()
      expect(h.env.signals[0]?.aborted).toBe(false)
      await h.fiber.dispose()
      expect(h.env.signals[0]?.aborted).toBe(true)
    })

    it("refuses Host-execution packages in overlays, even when allowed", async () => {
      const rows = new Map([["a", bot()]])
      const { ctx } = await start(rows, ["@deepseek-ai/dsh-bash-local"])
      await flush()
      const change = {
        overlay: [{ op: "add" as const, row: { id: "x", name: "@deepseek-ai/dsh-bash-local" } }],
      }
      expect(botOf(ctx).previewPreset("a", change)).toMatchObject({
        ok: false,
        problem: expect.stringContaining("runs on the Host"),
      })
      await expect(botOf(ctx).configurePreset("a", change)).rejects.toThrow("runs on the Host")
    })
  })
})

type Bundle = { sandbox: string; approval: string }

function presetsFake(table: Record<string, Bundle>, defaultPreset: string) {
  const knobs = (session: FakeAgent["session"]) => ({
    preset: (lastEvent(session, "permission/preset") as { preset: string } | undefined)?.preset,
    sandbox: (lastEvent(session, "sandbox/mode") as { mode: string } | undefined)?.mode,
    approval: (lastEvent(session, "approval/policy") as { policy: string } | undefined)?.policy,
  })
  const current = (session: FakeAgent["session"]) => {
    const state = knobs(session)
    const matches = (name: string) =>
      table[name]?.sandbox === state.sandbox && table[name]?.approval === state.approval
    if (state.preset !== undefined && matches(state.preset)) return state.preset
    return Object.keys(table).find(matches) ?? "custom"
  }
  return class extends Service {
    names = Object.keys(table)
    constructor(ctx: Context) {
      super(ctx, "permissionPresets")
      ctx.on(
        "agent/created" as never,
        (({ agent }: { agent: FakeAgent }) => {
          const state = knobs(agent.session)
          if (state.preset !== undefined || state.sandbox !== undefined) return
          this.set(agent.session, defaultPreset)
        }) as never,
        { prepend: true },
      )
    }
    resolve(name: string): Bundle {
      const spec = table[name]
      if (spec === undefined) throw new Error(`unknown preset "${name}"`)
      return spec
    }
    current = current
    set(session: FakeAgent["session"], name: string) {
      const spec = this.resolve(name)
      const state = knobs(session)
      if (current(session) !== name) session.append("permission/preset", { preset: name })
      if (state.sandbox !== spec.sandbox) session.append("sandbox/mode", { mode: spec.sandbox })
      if (state.approval !== spec.approval)
        session.append("approval/policy", { policy: spec.approval })
    }
  }
}

const DSH_PRESETS: Record<string, Bundle> = {
  "workspace-write": { sandbox: "workspace-write", approval: "ask" },
  "danger-full-access": { sandbox: "danger-full-access", approval: "never" },
}

const permissionEvents = (agent: FakeAgent) =>
  agent.session.events.filter((event) =>
    ["permission/preset", "sandbox/mode", "approval/policy"].includes(event.type),
  )

describe("bot-core permission of bot sessions", () => {
  it("records the bot permission through the knobs' setters without permission presets", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const main = await h.announce(h.agent("s1", "bot-a", "bot-a"))
    expect(permissionEvents(main)).toEqual([
      { type: "sandbox/mode", data: { mode: "danger-full-access" } },
      { type: "approval/policy", data: { policy: "never" } },
    ])
    const workspace = await h.announce(h.agent("w1", "standard", "standard"))
    expect(permissionEvents(workspace)).toEqual([])
  })

  it.each(["workspace-write", "danger-full-access"])(
    "records the bot preset over the profile default %s, after the presets pinned it",
    async (profileDefault) => {
      const h = await start(new Map([["a", bot()]]))
      await h.ctx.plugin(presetsFake(DSH_PRESETS, profileDefault))
      await flush()
      const presets = h.ctx.get("permissionPresets") as unknown as { current(s: unknown): string }
      const main = await h.announce(h.agent("s1", "bot-a", "bot-a"))
      expect(presets.current(main.session)).toBe("danger-full-access")
      expect(lastEvent(main.session, "permission/preset")).toEqual({ preset: "danger-full-access" })
      expect(lastEvent(main.session, "sandbox/mode")).toEqual({ mode: "danger-full-access" })
      expect(lastEvent(main.session, "approval/policy")).toEqual({ policy: "never" })
      const workspace = await h.announce(h.agent("w1", "standard", "standard"))
      expect(presets.current(workspace.session)).toBe(profileDefault)
    },
  )

  it("pins subagents, resumes and forks of bot sessions, and writes nothing already recorded", async () => {
    const h = await start(new Map([["a", bot()]]))
    await h.ctx.plugin(presetsFake(DSH_PRESETS, "workspace-write"))
    await flush()
    const main = await h.announce(h.agent("s1", "bot-a", "bot-a"))
    const child = await h.announce(
      h.agent("c1", "bot-a", "bot-a", undefined, { parentSession: "s1", origin: "subagent" }),
    )
    expect(lastEvent(child.session, "approval/policy")).toEqual({ policy: "never" })
    const recorded = permissionEvents(main).length
    h.live.delete("s1")
    await h.announce(main)
    expect(permissionEvents(main)).toHaveLength(recorded)
    const fork = h.agent("f1", "bot-a", "bot-a")
    fork.session.events.push(...main.session.events)
    await h.announce(fork)
    expect(permissionEvents(fork)).toHaveLength(recorded)
  })

  it("pins a blank bot session once it is switched onto its bot's preset", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const draft = await h.announce(h.agent("d1", "standard", "bot-a"))
    expect(permissionEvents(draft)).toEqual([])
    await flush()
    expect(draft.preset).toBe("bot-a")
    expect(lastEvent(draft.session, "approval/policy")).toEqual({ policy: "never" })
  })

  it("pins live bot Agents when it loads", async () => {
    const h = await start(new Map([["a", bot()]]))
    await flush()
    const main = await h.announce(h.agent("s1", "bot-a", "bot-a"))
    main.session.events.length = 0
    await h.fiber.dispose()
    await h.load()
    await flush()
    expect(lastEvent(main.session, "sandbox/mode")).toEqual({ mode: "danger-full-access" })
  })

  it("refuses a bot Agent when no permission preset has the bot's bundle", async () => {
    const h = await start(new Map([["a", bot()]]))
    await h.ctx.plugin(
      presetsFake(
        { "workspace-write": DSH_PRESETS["workspace-write"] as Bundle },
        "workspace-write",
      ),
    )
    await flush()
    await expect(h.announce(h.agent("s1", "bot-a", "bot-a"))).rejects.toThrow(
      'no permission preset has sandbox "danger-full-access" with approval "never"',
    )
    await expect(h.announce(h.agent("w1", "standard", "standard"))).resolves.toBeDefined()
  })
})
