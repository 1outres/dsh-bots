export type BotRoute =
  | { readonly kind: "direct" }
  | { readonly kind: "exit"; readonly exitId: string }

export interface Hold {
  readonly reason: string
  readonly at: number
}

interface RouteStamp {
  readonly hold: Hold | null
  readonly revision: number
  readonly updatedAt: number
}

export type BotRouteRecord =
  | (RouteStamp & {
      readonly route: Extract<BotRoute, { readonly kind: "direct" }>
      readonly releasedFrom: string | null
    })
  | (RouteStamp & {
      readonly route: Extract<BotRoute, { readonly kind: "exit" }>
      readonly releasedFrom: null
    })

export interface ExitRelay {
  readonly address: string
  readonly port: number
  readonly publicKey: string
}

export interface ExitLinkRecord {
  readonly botId: string
  readonly network: string
  readonly slot: number
}

export interface AbandonedGateway {
  readonly place: string
  readonly url: string
  readonly at: number
}

export interface KeyRotation {
  readonly publicKey: string
  readonly address: string
  readonly relay: ExitRelay
  readonly at: number
  readonly failure: string | null
}

export interface RetiredKey {
  readonly publicKey: string
  readonly at: number
}

export interface PhoneLinkRecord extends ExitLinkRecord {
  readonly phoneId: string
  readonly mac: string
}

export interface ExitPhone {
  readonly phoneId: string
  readonly vlan: number
  readonly mac: string
}

export type ExitPhonePath =
  | { readonly kind: "open"; readonly address: string; readonly gateway: string }
  | { readonly kind: "closed"; readonly reason: string }

export type PhonePath = { readonly kind: "direct" } | ExitPhonePath

export interface ExitRecord {
  readonly label: string
  readonly publicKey: string
  readonly address: string
  readonly relay: ExitRelay
  readonly links: readonly ExitLinkRecord[]
  readonly phones?: readonly PhoneLinkRecord[]
  readonly quarantine: Hold | null
  readonly abandoned: readonly AbandonedGateway[]
  readonly rotation?: KeyRotation
  readonly retired?: readonly RetiredKey[]
  readonly createdAt: number
}

export interface RouteChoice {
  readonly heldExit: string | null
  readonly now: number
}

export function sameRoute(a: BotRoute, b: BotRoute): boolean {
  if (a.kind === "direct" || b.kind === "direct") return a.kind === b.kind
  return a.exitId === b.exitId
}

export function chooseRoute(
  current: BotRouteRecord | undefined,
  route: BotRoute,
  { heldExit, now }: RouteChoice,
): BotRouteRecord {
  const stamp = { hold: null, revision: (current?.revision ?? 0) + 1, updatedAt: now }
  return route.kind === "direct"
    ? { route, releasedFrom: heldExit, ...stamp }
    : { route, releasedFrom: null, ...stamp }
}

export const holdBot = (record: BotRouteRecord, hold: Hold): BotRouteRecord =>
  record.hold === null ? { ...record, hold } : record

export const quarantineExit = (record: ExitRecord, quarantine: Hold): ExitRecord =>
  record.quarantine === null ? { ...record, quarantine } : record

export const clearQuarantine = (record: ExitRecord): ExitRecord => ({ ...record, quarantine: null })

export const startRotation = (record: ExitRecord, rotation: KeyRotation): ExitRecord => ({
  ...record,
  rotation,
})

export function dropRotation({ rotation: _, ...record }: ExitRecord): ExitRecord {
  return record
}

function requireRotation({ rotation }: ExitRecord): KeyRotation {
  if (rotation === undefined) throw new Error("the exit has no new key")
  return rotation
}

export const failRotation = (record: ExitRecord, failure: string): ExitRecord => ({
  ...record,
  rotation: { ...requireRotation(record), failure },
})

export const retryRotation = (record: ExitRecord): ExitRecord => ({
  ...record,
  rotation: { ...requireRotation(record), failure: null },
})

export function finishRotation(record: ExitRecord, now: number): ExitRecord {
  const { publicKey, address, relay, at } = requireRotation(record)
  const next = { ...dropRotation(record), publicKey, address, relay }
  if (publicKey === record.publicKey) return next
  const earlier = (record.retired ?? []).filter((key) => key.publicKey !== publicKey)
  return {
    ...next,
    abandoned: record.abandoned.filter((gateway) => gateway.at >= at),
    retired: [...earlier, { publicKey: record.publicKey, at: now }],
  }
}

export const forgetRetired = (record: ExitRecord, publicKey: string): ExitRecord => ({
  ...record,
  retired: (record.retired ?? []).filter((key) => key.publicKey !== publicKey),
})

export type ExitChange =
  | { readonly kind: "route"; readonly botId: string }
  | { readonly kind: "exit"; readonly exitId: string }

export type ExitStateView =
  | { readonly kind: "absent" }
  | { readonly kind: "checking" }
  | { readonly kind: "up"; readonly address: string; readonly at: number }
  | { readonly kind: "down"; readonly reason: string }
  | { readonly kind: "quarantined"; readonly reason: string }

export type ExitImageState = "ready" | "missing" | "downloadable" | "misconfigured"

export const DEVICES_PER_ACCOUNT = 5

export type ExitSupport =
  | { readonly kind: "no-environment" }
  | { readonly kind: "unsupported" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | {
      readonly kind: "ready"
      readonly networks: { readonly total: number; readonly free: number }
      readonly unconfirmed: readonly string[]
      readonly image: ExitImageState
      readonly botsPerExit: number
    }

export type ConnectorTraffic = "environment" | "phone"

export interface ExitAddRequest {
  readonly label: string
  readonly config: string
}

interface NewKey {
  readonly publicKey: string
  readonly relay: string
}

export type KeyChangeView =
  | (NewKey & { readonly state: "checking" })
  | (NewKey & { readonly state: "failed"; readonly reason: string })

export interface ExitView {
  readonly id: string
  readonly label: string
  readonly publicKey: string
  readonly relay: string
  readonly state: ExitStateView
  readonly setupCommand: string | null
  readonly abandoned: readonly string[]
  readonly keyChange: KeyChangeView | null
  readonly retired: readonly RetiredKey[]
  readonly phones: readonly string[]
}

export interface BotRouteView {
  readonly botId: string
  readonly name: string
  readonly route: BotRoute | null
  readonly hold: Hold | null
}

export interface BotExitsView {
  readonly support: ExitSupport
  readonly exits: readonly ExitView[]
  readonly routes: readonly BotRouteView[]
}

export interface BotExitsApi {
  watch(signal?: AbortSignal): AsyncIterable<BotExitsView>
  addExit(request: ExitAddRequest): Promise<BotExitsView>
  replaceExitKey(exitId: string, config: string): Promise<BotExitsView>
  removeExit(exitId: string): Promise<BotExitsView>
  clearExit(exitId: string): Promise<BotExitsView>
  forgetAbandonedGateways(exitId: string): Promise<BotExitsView>
  retryExitKey(exitId: string): Promise<BotExitsView>
  cancelExitKey(exitId: string): Promise<BotExitsView>
  forgetRetiredKey(exitId: string, publicKey: string): Promise<BotExitsView>
  rebuildExitGateway(exitId: string): Promise<BotExitsView>
  checkExits(): Promise<BotExitsView>
  setRoute(botId: string, route: BotRoute): Promise<BotExitsView>
}

export class EnvironmentHeldError extends Error {
  override readonly name: string = "EnvironmentHeldError"
}
