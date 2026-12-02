import type { SessionLog } from "../conversations/history"
import { isDelegation } from "../turns/parties"

interface LoggedUserMessage {
  readonly id?: unknown
  readonly source?: {
    readonly kind: string
    readonly principal?: unknown
    readonly rpcId?: unknown
  }
}

export function delegationIn(log: SessionLog): string | undefined {
  for (const event of log.events.slice(log.inheritedEventCount)) {
    if (event.type !== "user/message") continue
    const { id, source } = event.data as LoggedUserMessage
    if (source !== undefined && isDelegation(source) && typeof id === "string") return id
  }
  return undefined
}
