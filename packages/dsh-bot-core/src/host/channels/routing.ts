import { ALL_CHANNELS, type ChannelTargets, someChannels } from "./targets"

export type MainMessageRole =
  | { readonly kind: "person"; readonly requestId?: string }
  | { readonly kind: "notice" }
  | { readonly kind: "other" }

export type MainMessageSource =
  | { readonly kind: "person"; readonly from: ChannelTargets | undefined }
  | { readonly kind: "notice" }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export function messageRoleOf(data: unknown): MainMessageRole {
  if (!isRecord(data) || !isRecord(data.source)) return { kind: "other" }
  if (data.source.kind === "user") {
    const requestId = data.source.rpcId
    return { kind: "person", ...(typeof requestId === "string" ? { requestId } : {}) }
  }
  return data.source.form === "notice" ? { kind: "notice" } : { kind: "other" }
}

const mergedTargets = (current: ChannelTargets, from: ChannelTargets): ChannelTargets =>
  current.kind === "all" || from.kind === "all"
    ? ALL_CHANNELS
    : someChannels([...current.channelIds, ...from.channelIds])

export const targetsAfter = (
  current: ChannelTargets | undefined,
  source: MainMessageSource,
): ChannelTargets | undefined => {
  if (source.kind === "notice") return ALL_CHANNELS
  if (source.from === undefined) return current
  return current === undefined ? source.from : mergedTargets(current, source.from)
}

interface TurnRouting {
  readonly targets: ChannelTargets | undefined
  readonly announced: boolean
}

export interface ReplyRouting {
  turnStarted(sessionId: string): void
  messageArrived(sessionId: string, source: MainMessageSource): ChannelTargets | undefined
  targetsOf(sessionId: string): ChannelTargets
  turnEnded(sessionId: string): ChannelTargets
}

export function createReplyRouting(): ReplyRouting {
  const turns = new Map<string, TurnRouting>()
  return {
    turnStarted(sessionId) {
      turns.delete(sessionId)
    },
    messageArrived(sessionId, source) {
      const current = turns.get(sessionId)
      const targets = targetsAfter(current?.targets, source)
      turns.set(sessionId, { targets, announced: true })
      if (current?.announced === true) return undefined
      return targets ?? ALL_CHANNELS
    },
    targetsOf: (sessionId) => turns.get(sessionId)?.targets ?? ALL_CHANNELS,
    turnEnded(sessionId) {
      const targets = turns.get(sessionId)?.targets ?? ALL_CHANNELS
      turns.delete(sessionId)
      return targets
    },
  }
}
