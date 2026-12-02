import type { LoggedEvent } from "../conversations/history"

export interface PendingTool {
  readonly callId: string
  readonly name: string
  readonly since: number
}

export interface TurnProgress {
  readonly turn: number
  readonly step?: number
  readonly pending: readonly PendingTool[]
}

interface OpenTurn {
  readonly turn: number
  step: number | undefined
  readonly pending: Map<string, PendingTool>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

const numberAt = (data: unknown, key: string): number | undefined => {
  const value = isRecord(data) ? data[key] : undefined
  return typeof value === "number" ? value : undefined
}

const stringAt = (data: unknown, key: string): string | undefined => {
  const value = isRecord(data) ? data[key] : undefined
  return typeof value === "string" ? value : undefined
}

function answeredCall(data: unknown): string | undefined {
  const message = isRecord(data) ? data.message : undefined
  return stringAt(message, "toolCallId")
}

export function progressOf(events: readonly LoggedEvent[]): TurnProgress | undefined {
  let open: OpenTurn | undefined
  for (const event of events) {
    switch (event.type) {
      case "turn/start": {
        const turn = numberAt(event.data, "turn")
        open = turn === undefined ? undefined : { turn, step: undefined, pending: new Map() }
        break
      }
      case "turn/end":
        open = undefined
        break
      case "step/start":
        if (open !== undefined) open.step = numberAt(event.data, "step")
        break
      case "tool/call": {
        const callId = stringAt(event.data, "callId")
        const name = stringAt(event.data, "name")
        if (open !== undefined && callId !== undefined && name !== undefined) {
          open.pending.set(callId, { callId, name, since: event.time })
        }
        break
      }
      case "tool/result": {
        const callId = answeredCall(event.data)
        if (open !== undefined && callId !== undefined) open.pending.delete(callId)
        break
      }
    }
  }
  if (open === undefined) return undefined
  return {
    turn: open.turn,
    ...(open.step === undefined ? {} : { step: open.step }),
    pending: [...open.pending.values()],
  }
}
