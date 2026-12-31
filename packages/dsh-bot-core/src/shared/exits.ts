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

export interface ExitRecord {
  readonly label: string
  readonly publicKey: string
  readonly address: string
  readonly relay: ExitRelay
  readonly links: readonly ExitLinkRecord[]
  readonly quarantine: Hold | null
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
