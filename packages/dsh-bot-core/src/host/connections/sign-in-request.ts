import type { BotConnectionProvider } from "../../connector-contract"
import { connectionLabelProblem } from "../../shared/connections"
import type { ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import type { ConnectionServices } from "./services"
import type { ConnectionStore } from "./store"

export interface SignInRequestDeps {
  providers: Pick<ConnectionProviders, "get">
  services: ConnectionServices
  store: Pick<ConnectionStore, "get">
  exists(botId: string): boolean
}

export interface SignInRequest {
  readonly provider: BotConnectionProvider
  readonly services: readonly string[]
  readonly label?: string
  readonly botId?: string
  readonly existing?: ConnectionRecord
  readonly extra: Readonly<Record<string, unknown>>
}

export interface SignInRequestShape {
  readonly kind: "oauth" | "managed"
  readonly extraKeys: readonly string[]
}

const KEYS = ["provider", "services", "label", "botId", "connectionId"]

function stringList(input: unknown, what: string): readonly string[] {
  if (
    !Array.isArray(input) ||
    input.length === 0 ||
    input.some((item) => typeof item !== "string")
  ) {
    throw new Error(`${what} must list at least one connector`)
  }
  return [...new Set(input as string[])]
}

function kindProblem(provider: BotConnectionProvider, kind: SignInRequestShape["kind"]) {
  if (provider.kind === kind) return undefined
  return kind === "oauth"
    ? `${provider.name} does not sign in with OAuth`
    : `${provider.name} signs in with OAuth; use authorize`
}

export function parseSignInRequest(
  input: unknown,
  deps: SignInRequestDeps,
  shape: SignInRequestShape,
): SignInRequest {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("the request must be an object")
  }
  const request = input as Record<string, unknown>
  const known = new Set([...KEYS, ...shape.extraKeys])
  for (const key of Object.keys(request)) {
    if (!known.has(key)) throw new Error(`"${key}" is not part of a sign-in request`)
  }
  const provider =
    typeof request.provider === "string" ? deps.providers.get(request.provider) : undefined
  if (provider === undefined) throw new Error("the provider is not registered")
  const wrongKind = kindProblem(provider, shape.kind)
  if (wrongKind !== undefined) throw new Error(wrongKind)
  const again = shape.kind === "managed" && request.connectionId !== undefined
  if (again && request.services !== undefined) {
    throw new Error('"services" is not part of a sign-in again')
  }
  const offered = new Set(deps.services.of(provider.id).map((service) => service.connectorId))
  const asked = again ? [] : stringList(request.services, "services")
  for (const service of asked) {
    if (!offered.has(service))
      throw new Error(`"${service}" is not a connector of ${provider.name}`)
  }
  let label: string | undefined
  if (request.label !== undefined) {
    if (typeof request.label !== "string") throw new Error("label must be text")
    const problem = connectionLabelProblem(request.label)
    if (problem !== undefined) throw new Error(problem)
    label = request.label.trim()
  }
  let botId: string | undefined
  if (request.botId !== undefined) {
    if (typeof request.botId !== "string" || !deps.exists(request.botId)) {
      throw new Error("the bot does not exist")
    }
    botId = request.botId
  }
  let existing: ConnectionRecord | undefined
  if (request.connectionId !== undefined) {
    existing =
      typeof request.connectionId === "string" ? deps.store.get(request.connectionId) : undefined
    if (existing?.provider !== provider.id) throw new Error("no such connection of this provider")
  }
  const extra = Object.fromEntries(shape.extraKeys.map((key) => [key, request[key]]))
  return {
    provider,
    services: existing !== undefined && again ? existing.services : asked,
    ...(label === undefined ? {} : { label }),
    ...(botId === undefined ? {} : { botId }),
    ...(existing === undefined ? {} : { existing }),
    extra,
  }
}
