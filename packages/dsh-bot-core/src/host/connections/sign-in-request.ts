import type { BotConnectionProvider } from "../../connector-contract"
import { connectionLabelProblem } from "../../shared/connections"
import { botSubject, type ConnectorSubject, workspaceSubject } from "../../shared/connectors"
import type { ConnectionRecord } from "./domain"
import type { ConnectionProviders } from "./providers"
import type { ConnectionServices } from "./services"
import type { ConnectionStore } from "./store"

export interface SignInRequestDeps {
  providers: Pick<ConnectionProviders, "get">
  services: ConnectionServices
  store: Pick<ConnectionStore, "get">
  exists(subject: ConnectorSubject): boolean
}

export interface SignInRequest {
  readonly provider: BotConnectionProvider
  readonly services: readonly string[]
  readonly label?: string
  readonly subject?: ConnectorSubject
  readonly existing?: ConnectionRecord
  readonly extra: Readonly<Record<string, unknown>>
}

export interface SignInRequestShape {
  readonly kind: BotConnectionProvider["kind"]
  readonly extraKeys: readonly string[]
}

const KEYS = ["provider", "services", "label", "subject", "connectionId"]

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
  return `${provider.name} ${notKind(kind)}; ${useKind(provider.kind)}`
}

function notKind(kind: SignInRequestShape["kind"]): string {
  switch (kind) {
    case "oauth":
      return "does not sign in with OAuth"
    case "managed":
      return "does not sign in with its own steps"
    case "credential":
      return "does not connect with a key"
    case "secret":
      return "does not keep secret values"
  }
}

function useKind(kind: SignInRequestShape["kind"]): string {
  switch (kind) {
    case "oauth":
      return "it signs in with OAuth: use authorize"
    case "managed":
      return "it signs in with its own steps: use begin"
    case "credential":
      return "it connects with a key: use connectCredential"
    case "secret":
      return "it keeps secret values: use connectCredential"
  }
}

function onlyKeys(value: Record<string, unknown>, keys: readonly string[], what: string) {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`"${key}" is not part of ${what}`)
  }
}

function subjectOf(input: unknown): ConnectorSubject {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("the subject must be an object")
  }
  const subject = input as Record<string, unknown>
  switch (subject.kind) {
    case "bot": {
      onlyKeys(subject, ["kind", "botId"], "a bot subject")
      if (typeof subject.botId !== "string" || subject.botId === "") {
        throw new Error("a bot subject needs its bot id")
      }
      return botSubject(subject.botId)
    }
    case "workspace": {
      onlyKeys(subject, ["kind", "workspaceId"], "a Workspace subject")
      if (typeof subject.workspaceId !== "string" || subject.workspaceId === "") {
        throw new Error("a Workspace subject needs its Workspace id")
      }
      return workspaceSubject(subject.workspaceId)
    }
    default:
      throw new Error('the subject kind must be "bot" or "workspace"')
  }
}

function missingSubjectText(subject: ConnectorSubject): string {
  switch (subject.kind) {
    case "bot":
      return "the bot does not exist"
    case "workspace":
      return `there is no Workspace "${subject.workspaceId}"`
  }
}

function keepsServices(kind: SignInRequestShape["kind"]): boolean {
  switch (kind) {
    case "oauth":
      return false
    case "managed":
    case "credential":
    case "secret":
      return true
  }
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
  const again = keepsServices(shape.kind) && request.connectionId !== undefined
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
  let subject: ConnectorSubject | undefined
  if (request.subject !== undefined) {
    subject = subjectOf(request.subject)
    if (!deps.exists(subject)) throw new Error(missingSubjectText(subject))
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
    ...(subject === undefined ? {} : { subject }),
    ...(existing === undefined ? {} : { existing }),
    extra,
  }
}
