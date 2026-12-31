export const PHONE_COMMANDS = [
  "ready",
  "assign",
  "unreserve",
  "route",
  "release",
  "erase",
  "break",
  "retire",
  "restore",
  "detach",
] as const

export type PhoneCommand = (typeof PHONE_COMMANDS)[number]

export type PoolCommand =
  | { readonly type: "ready"; readonly phoneId: string }
  | { readonly type: "route"; readonly phoneId: string }
  | { readonly type: "detach"; readonly phoneId: string }
  | {
      readonly type: Exclude<PhoneCommand, "ready" | "route" | "detach">
      readonly phoneId: string
    }
  | { readonly type: "decline"; readonly botId: string }

export type PhoneStage = "setup" | "reset" | "free" | "leased" | "kept" | "broken" | "retired"
export type PhoneLink = "open" | "closed" | "unmanaged" | "unknown"

export type PhoneGuard =
  | { readonly kind: "missing"; readonly names: readonly string[] }
  | { readonly kind: "unread"; readonly reason: string }

export type PhoneView = {
  readonly id: string
  readonly listed: boolean
  readonly model: string | null
  readonly ssid: string | null
  readonly vlan: number | null
  readonly stage: PhoneStage
  readonly botId: string | null
  readonly bot: string | null
  readonly exit: boolean
  readonly routed: boolean
  readonly since: number
  readonly connection: "ready" | "absent" | "unauthorized" | "offline" | "booting" | null
  readonly battery: number | null
  readonly network: PhoneLink
  readonly problem: string | null
  readonly guard: PhoneGuard | null
  readonly actions: readonly PhoneCommand[]
}

export type WaitingView = {
  readonly botId: string
  readonly bot: string
  readonly reason: string
  readonly since: number
}

export type PoolView = {
  readonly phones: readonly PhoneView[]
  readonly waiting: readonly WaitingView[]
}

export type PoolDown =
  | {
      readonly type: "pool"
      readonly botId: string
      readonly exit: boolean
      readonly pool: PoolView
    }
  | { readonly type: "done" }
  | { readonly type: "failed"; readonly message: string }

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 200

export function parsePoolCommand(item: unknown): PoolCommand {
  const { type, phoneId, botId } = (item ?? {}) as Readonly<Record<string, unknown>>
  if (type === "decline" && isText(botId)) return { type, botId }
  const command = PHONE_COMMANDS.find((candidate) => candidate === type)
  if (command === undefined || !isText(phoneId)) throw new Error("unknown phone pool command")
  return { type: command, phoneId }
}
