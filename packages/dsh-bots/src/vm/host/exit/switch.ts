import type { Verdict } from "./verdict"

export const SWITCH_STAGES = [
  "check-route",
  "disarm",
  "quiesce",
  "stop",
  "rewire",
  "verify-wiring",
  "start",
  "check-bot",
  "arm",
] as const

export type SwitchStage = (typeof SWITCH_STAGES)[number]

export interface SwitchPorts {
  checkRoute(signal: AbortSignal): Promise<Verdict>
  disarm(signal: AbortSignal): Promise<void>
  quiesce(signal: AbortSignal): Promise<void>
  stop(signal: AbortSignal): Promise<void>
  rewire(signal: AbortSignal): Promise<void>
  verifyWiring(signal: AbortSignal): Promise<Verdict>
  start(signal: AbortSignal): Promise<void>
  checkBot(signal: AbortSignal): Promise<Verdict>
  arm(signal: AbortSignal): Promise<void>
  halt(): Promise<void>
}

export type SwitchOutcome =
  | { readonly kind: "done" }
  | {
      readonly kind: "held"
      readonly stage: SwitchStage
      readonly reason: string
      readonly leak: boolean
      readonly vm: "untouched" | "stopped" | "unknown"
    }

const BEFORE_THE_VM_CHANGES: readonly SwitchStage[] = ["check-route", "disarm"]

type StageRunner = (ports: SwitchPorts, signal: AbortSignal) => Promise<Verdict | undefined>

const RUNNERS: Readonly<Record<SwitchStage, StageRunner>> = {
  "check-route": (ports, signal) => ports.checkRoute(signal),
  disarm: async (ports, signal) => {
    await ports.disarm(signal)
    return undefined
  },
  quiesce: async (ports, signal) => {
    await ports.quiesce(signal)
    return undefined
  },
  stop: async (ports, signal) => {
    await ports.stop(signal)
    return undefined
  },
  rewire: async (ports, signal) => {
    await ports.rewire(signal)
    return undefined
  },
  "verify-wiring": (ports, signal) => ports.verifyWiring(signal),
  start: async (ports, signal) => {
    await ports.start(signal)
    return undefined
  },
  "check-bot": (ports, signal) => ports.checkBot(signal),
  arm: async (ports, signal) => {
    await ports.arm(signal)
    return undefined
  },
}

interface StageFailure {
  readonly reason: string
  readonly leak: boolean
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function failureOf(
  stage: SwitchStage,
  ports: SwitchPorts,
  signal: AbortSignal,
): Promise<StageFailure | undefined> {
  try {
    signal.throwIfAborted()
    const verdict = await RUNNERS[stage](ports, signal)
    if (verdict !== undefined && verdict.kind !== "pass") {
      return { reason: verdict.problems.join("; "), leak: verdict.kind === "leak" }
    }
    signal.throwIfAborted()
    return undefined
  } catch (error) {
    return { reason: messageOf(error), leak: false }
  }
}

async function held(
  stage: SwitchStage,
  failure: StageFailure,
  ports: SwitchPorts,
): Promise<SwitchOutcome> {
  if (BEFORE_THE_VM_CHANGES.includes(stage)) {
    return { kind: "held", stage, ...failure, vm: "untouched" }
  }
  try {
    await ports.halt()
    return { kind: "held", stage, ...failure, vm: "stopped" }
  } catch (error) {
    const reason = `${failure.reason}; the VM could not be stopped: ${messageOf(error)}`
    return { kind: "held", stage, reason, leak: failure.leak, vm: "unknown" }
  }
}

export async function runSwitch(ports: SwitchPorts, signal: AbortSignal): Promise<SwitchOutcome> {
  for (const stage of SWITCH_STAGES) {
    const failure = await failureOf(stage, ports, signal)
    if (failure !== undefined) return held(stage, failure, ports)
  }
  return { kind: "done" }
}
