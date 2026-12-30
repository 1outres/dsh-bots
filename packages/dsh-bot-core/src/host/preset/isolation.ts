import { botIdOfPreset } from "../../shared/preset"
import type { BotToolExecution } from "../../shared/tool-execution"
import type { SessionIdentity } from "./identity"

export interface ToolEntry {
  readonly name: string
  readonly origin?: ToolEntry | undefined
}

export interface ToolCall {
  readonly name: string
  readonly direct: boolean
  readonly definition?: ToolEntry | undefined
}

export interface IsolationRegistration {
  readonly revision: string
  readonly hostTools: readonly string[]
  readonly toolExecution: BotToolExecution
}

export interface IsolationDeps<A extends object> {
  presetOf(agent: A): string | undefined
  sessionOf(agent: A): SessionIdentity
  isBot(botId: string): boolean
  registration(botId: string): IsolationRegistration | undefined
  parentOf(agent: A): A | undefined
  globalTools(): readonly ToolEntry[]
  visibleTools(agent: A): readonly ToolEntry[] | undefined
  offeredTools(agent: A): readonly ToolEntry[] | undefined
  restrict(agent: A, deny: readonly string[]): () => void
  guard(agent: A, guard: (call: ToolCall) => string | undefined): () => void
  agents(): Iterable<A>
  label(agent: A): string
  warn(message: string): void
}

interface BotVerdict {
  readonly kind: "bot"
  readonly botId: string
  readonly preset: string
  readonly hostTools: ReadonlySet<string>
  readonly toolExecution: BotToolExecution
}

export type Verdict =
  | { readonly kind: "none" }
  | BotVerdict
  | { readonly kind: "lockdown"; readonly reason: string }

export interface Isolation<A extends object> {
  created(agent: A): void
  resync(): void
  denial(agent: A, call: ToolCall): string | undefined
  verdict(agent: A): Verdict
  dispose(): void
}

export class BotIsolationError extends Error {
  constructor(agent: string, preset: string, cause: unknown) {
    super(
      `bot-core: could not isolate Agent "${agent}" (preset "${preset}"), so it is not started: ${
        cause instanceof Error ? cause.message : String(cause)
      }`,
      { cause },
    )
    this.name = "BotIsolationError"
  }
}

const RUN_CODE = "run_code"
const NONE: Verdict = { kind: "none" }
const MAX_PASSES = 5
const RECORD = Symbol.for("@loutres/dsh-bot-core/isolation")

interface Pin {
  readonly preset: string
  readonly revision: string
  readonly hostTools: ReadonlySet<string>
  readonly toolExecution?: BotToolExecution
  readonly environment?: true
}

interface Allowance {
  readonly hostTools: ReadonlySet<string>
  readonly toolExecution: BotToolExecution
}

const NO_ALLOWANCE: Allowance = { hostTools: new Set(), toolExecution: "native" }

interface AgentRecord {
  verdict: Verdict
  preset: string | undefined
  pin?: Pin | undefined
  maskKey: string
  unmask?: (() => void) | undefined
  unguard?: (() => void) | undefined
}

function isInactive(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "INACTIVE_EFFECT"
  )
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

type HostTools = ReadonlyMap<string, ToolEntry>

function hostToolsOf(globals: readonly ToolEntry[]): HostTools {
  return new Map(globals.map((tool) => [tool.name, tool]))
}

function isHostTool(tool: ToolEntry, host: HostTools): boolean {
  for (let current: ToolEntry | undefined = tool; current !== undefined; current = current.origin) {
    if (host.get(current.name) === current) return true
  }
  return false
}

const RETRY_ADVICE: Record<BotToolExecution, string> = {
  native: "call it again in your next step.",
  ptc: "call it in a new run_code call. A retry in this program fails again.",
}

function unresolvedReason(
  verdict: BotVerdict,
  host: HostTools,
  own: ReadonlySet<string>,
  tool: string,
): string {
  if (own.has(tool)) {
    return `"${tool}" was updated after this step started, so this call did not run. You may still use it: ${RETRY_ADVICE[verdict.toolExecution]}`
  }
  return host.has(tool) ? hostToolReason(tool) : `"${tool}" is not available to this bot now.`
}

const hostToolReason = (tool: string) => `"${tool}" is a Host tool this bot may not use.`

function refusal(
  verdict: Verdict,
  host: HostTools,
  ownTools: () => ReadonlySet<string>,
  call: ToolCall,
): string | undefined {
  const tool = call.name
  if (verdict.kind === "none") return undefined
  if (verdict.kind === "lockdown")
    return `This Agent is locked down by bot-core: ${verdict.reason}.`
  if (tool === RUN_CODE) return undefined
  if (verdict.toolExecution === "ptc" && call.direct) {
    return `"${tool}" can only be called from inside a run_code program: this bot runs its tools as programs.`
  }
  if (verdict.hostTools.has(tool)) return undefined
  if (call.definition === undefined) return unresolvedReason(verdict, host, ownTools(), tool)
  return isHostTool(call.definition, host) ? hostToolReason(tool) : undefined
}

export function createIsolation<A extends object>(deps: IsolationDeps<A>): Isolation<A> {
  let busy = false
  let dirty = false
  let closed = false

  const recordOf = (agent: A): AgentRecord | undefined =>
    Reflect.get(agent, RECORD) as AgentRecord | undefined
  const attach = (agent: A, record: AgentRecord) => {
    Object.defineProperty(agent, RECORD, { value: record, configurable: true, enumerable: false })
  }

  const botOfPreset = (preset: string | undefined): string | undefined => {
    if (preset === undefined) return undefined
    const botId = botIdOfPreset(preset)
    return botId !== undefined && deps.isBot(botId) ? botId : undefined
  }

  const allowanceOf = (pin: Pin): Allowance => ({
    hostTools: pin.hostTools,
    toolExecution: pin.toolExecution === "ptc" ? "ptc" : "native",
  })

  const pinnedAllowance = (agent: A, botId: string, preset: string): Allowance => {
    const registration = deps.registration(botId)
    if (registration === undefined) return NO_ALLOWANCE
    const record = recordOf(agent)
    if (record?.pin?.preset === preset) return allowanceOf(record.pin)
    const parent = deps.parentOf(agent)
    const inherited = parent === undefined ? undefined : recordOf(parent)?.pin
    const pin: Pin =
      inherited?.preset === preset
        ? inherited
        : {
            preset,
            revision: registration.revision,
            hostTools: new Set(registration.hostTools),
            toolExecution: registration.toolExecution,
            environment: true,
          }
    if (record !== undefined) record.pin = pin
    pendingPins.set(agent, pin)
    return allowanceOf(pin)
  }
  const pendingPins = new WeakMap<A, Pin>()

  const classify = (agent: A): Verdict => {
    const preset = deps.presetOf(agent)
    const presetBot = botOfPreset(preset)
    const session = deps.sessionOf(agent)
    if (session.kind === "unverified") return { kind: "lockdown", reason: session.reason }
    const sessionBot = session.kind === "bot" ? session.botId : undefined
    if (presetBot === undefined && sessionBot === undefined) return NONE
    if (presetBot !== undefined && presetBot === sessionBot && preset !== undefined) {
      const pin = recordOf(agent)?.pin
      if (pin?.preset === preset && pin.environment !== true) {
        return {
          kind: "lockdown",
          reason: `it runs a revision of bot "${presetBot}"'s Agent preset from before bot environments, outside the bot's environment`,
        }
      }
      return {
        kind: "bot",
        botId: presetBot,
        preset,
        ...pinnedAllowance(agent, presetBot, preset),
      }
    }
    const reason =
      sessionBot === undefined
        ? `it runs bot "${presetBot}"'s Agent preset outside that bot's sessions`
        : `it runs a session of bot "${sessionBot}" under Agent preset "${preset ?? "(none)"}" instead of that bot's preset`
    return { kind: "lockdown", reason }
  }

  const ownOf = (agent: A, globals: readonly ToolEntry[]): Set<string> => {
    const host = hostToolsOf(globals)
    const own = new Set<string>()
    for (const tool of [...(deps.visibleTools(agent) ?? []), ...(deps.offeredTools(agent) ?? [])]) {
      if (!isHostTool(tool, host)) own.add(tool.name)
    }
    return own
  }

  const refusalOf = (agent: A, verdict: Verdict, call: ToolCall): string | undefined => {
    const globals = deps.globalTools()
    return refusal(verdict, hostToolsOf(globals), () => ownOf(agent, globals), call)
  }

  const denyOf = (
    own: ReadonlySet<string>,
    verdict: Verdict,
    globals: readonly ToolEntry[],
  ): string[] => {
    if (verdict.kind === "none") return []
    return globals
      .map((tool) => tool.name)
      .filter(
        (name) => !own.has(name) && (verdict.kind === "lockdown" || !verdict.hostTools.has(name)),
      )
      .sort()
  }

  const lift = (agent: A, unmask: (() => void) | undefined) => {
    try {
      unmask?.()
    } catch (error) {
      if (!isInactive(error)) {
        deps.warn(
          `bot-core: could not lift an old tool mask of "${deps.label(agent)}": ${describe(error)}`,
        )
      }
    }
  }

  const apply = (agent: A, verdict: Verdict) => {
    const preset = deps.presetOf(agent)
    let record = recordOf(agent)
    if (record === undefined) {
      if (verdict.kind === "none") return
      record = { verdict, preset, pin: pendingPins.get(agent), maskKey: "" }
      attach(agent, record)
    }
    const target = record
    if (target.unguard === undefined && verdict.kind !== "none") {
      target.unguard = deps.guard(agent, (call) => refusalOf(agent, target.verdict, call))
    }
    if (target.preset !== preset) {
      target.verdict = verdict
      target.preset = preset
      const unmask = target.unmask
      target.unmask = undefined
      target.maskKey = ""
      lift(agent, unmask)
    }
    const globals = deps.globalTools()
    const deny = denyOf(ownOf(agent, globals), verdict, globals)
    const key = deny.join("\n")
    if (key !== target.maskKey) {
      const unmask = deny.length === 0 ? undefined : deps.restrict(agent, deny)
      const previous = target.unmask
      target.unmask = unmask
      target.maskKey = key
      lift(agent, previous)
    }
    target.verdict = verdict
  }

  const pass = () => {
    for (const agent of deps.agents()) {
      try {
        apply(agent, classify(agent))
      } catch (error) {
        if (isInactive(error)) continue
        deps.warn(
          `bot-core: could not update the isolation of "${deps.label(agent)}"; its previous mask and guard stay: ${describe(error)}`,
        )
      }
    }
  }

  const exclusive = (work: () => void) => {
    busy = true
    try {
      work()
      let passes = 0
      while (dirty && !closed) {
        dirty = false
        if (++passes > MAX_PASSES) {
          deps.warn("bot-core: tool masks kept changing; stopped re-deriving them for now")
          break
        }
        pass()
      }
    } finally {
      busy = false
    }
  }

  return {
    created(agent) {
      if (closed) return
      exclusive(() => {
        let verdict: Verdict
        try {
          verdict = classify(agent)
        } catch (error) {
          throw new BotIsolationError(deps.label(agent), "unknown", error)
        }
        try {
          apply(agent, verdict)
        } catch (error) {
          throw new BotIsolationError(
            deps.label(agent),
            verdict.kind === "bot" ? verdict.preset : (deps.presetOf(agent) ?? "unknown"),
            error,
          )
        }
        if (verdict.kind === "lockdown") {
          deps.warn(`bot-core: Agent "${deps.label(agent)}" is locked down: ${verdict.reason}`)
        }
      })
    },

    resync() {
      if (closed) return
      dirty = true
      if (busy) return
      exclusive(() => {})
    },

    denial(agent, call) {
      const record = recordOf(agent)
      return refusalOf(agent, record?.verdict ?? classify(agent), call)
    },

    verdict(agent) {
      return recordOf(agent)?.verdict ?? classify(agent)
    },

    dispose() {
      closed = true
    },
  }
}
