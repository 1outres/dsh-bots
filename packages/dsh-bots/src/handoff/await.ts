import type { ControlChange, ControlReturn, HumanControl } from "./control"
import { USER_IN_CONTROL } from "./guard"
import type { HandoffWording } from "./wording"

export const DEFAULT_HANDOFF_MINUTES = 10
export const MAX_HANDOFF_MINUTES = 30
const MAX_REASON = 500

export interface HandoffRequest {
  readonly reason: string
  readonly waitMs: number
}

export function handoffRequest(args: {
  readonly reason: string
  readonly wait_minutes?: number | undefined
}): HandoffRequest {
  const reason = args.reason.trim()
  if (reason === "") throw new Error("reason must say what the person should do")
  if (reason.length > MAX_REASON) {
    throw new Error(`reason is longer than ${MAX_REASON} characters`)
  }
  const minutes = args.wait_minutes ?? DEFAULT_HANDOFF_MINUTES
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_HANDOFF_MINUTES) {
    throw new Error(`wait_minutes must be an integer from 1 to ${MAX_HANDOFF_MINUTES}`)
  }
  return { reason, waitMs: minutes * 60_000 }
}

export type HandoffOutcome =
  | { readonly kind: "returned"; readonly how: ControlReturn; readonly tookMs: number }
  | { readonly kind: "declined" }
  | { readonly kind: "timed-out"; readonly personInControl: boolean }

export interface HandoffDeps {
  readonly control: HumanControl
  deadline(ms: number): AbortSignal
  now(): number
}

export async function awaitHandoff(
  deps: HandoffDeps,
  botId: string,
  reason: string,
  waitMs: number,
  signal: AbortSignal,
): Promise<HandoffOutcome> {
  const { control } = deps
  const request = control.request(botId, reason)
  let taken = control.view(botId).controller === "human"
  let takenAt = deps.now()
  const deadline = deps.deadline(waitMs)
  try {
    return await new Promise<HandoffOutcome>((resolve, reject) => {
      const finish = (outcome: HandoffOutcome | Error) => {
        off()
        signal.removeEventListener("abort", aborted)
        deadline.removeEventListener("abort", expired)
        if (outcome instanceof Error) reject(outcome)
        else resolve(outcome)
      }
      const off = control.subscribe((changed: string, change: ControlChange) => {
        if (changed !== botId) return
        switch (change.kind) {
          case "taken":
            if (!taken) takenAt = deps.now()
            taken = true
            break
          case "take-failed":
            taken = false
            break
          case "returned":
            if (taken) finish({ kind: "returned", how: change.how, tookMs: deps.now() - takenAt })
            break
          case "declined":
            if (change.requestId === request.id && !taken) finish({ kind: "declined" })
            break
        }
      })
      const aborted = () =>
        finish(signal.reason instanceof Error ? signal.reason : new Error("the turn stopped"))
      const expired = () =>
        finish({ kind: "timed-out", personInControl: control.view(botId).controller === "human" })
      if (signal.aborted) aborted()
      signal.addEventListener("abort", aborted, { once: true })
      deadline.addEventListener("abort", expired, { once: true })
    })
  } finally {
    control.endRequest(botId, request.id)
  }
}

export function outcomeText(
  outcome: HandoffOutcome,
  { thing, requestTool }: Pick<HandoffWording, "thing" | "requestTool">,
): string {
  switch (outcome.kind) {
    case "returned":
      return outcome.how === "handed-back"
        ? `The person took over and handed ${thing} back after ${Math.round(outcome.tookMs / 1000)} s. What they did is not reported: check the screen before continuing.`
        : `The person took over, then their viewer closed after ${Math.round(outcome.tookMs / 1000)} s, which gave ${thing} back. They may not have finished: check the screen.`
    case "declined":
      return "The person turned the request down without taking over. Continue another way or ask them in the conversation."
    case "timed-out":
      return outcome.personInControl
        ? `The wait ran out while the person still operates ${thing}; tools that change the screen fail with ${USER_IN_CONTROL} until they hand it back. Do other work or call ${requestTool} again to wait longer.`
        : `Nobody took over before the wait ran out. Tell the person in the conversation what you need, or call ${requestTool} again later.`
  }
}
