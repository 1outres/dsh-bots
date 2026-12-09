import {
  type ConnectionIdentity,
  type ConnectionProviderView,
  type CredentialConnectionView,
  type CredentialConnectRequest,
  type CredentialField,
  credentialFieldRequired,
  credentialPatternMatches,
  credentialServerPlain,
  type SecretConnectionView,
} from "../../shared/connections"
import type { ConnectorSubject } from "../../shared/connectors"

export interface CredentialDraft {
  readonly server: string
  readonly values: Readonly<Record<string, string>>
  readonly consent: boolean
  readonly label: string
  readonly services: readonly string[]
}

export type CredentialTarget =
  | { readonly kind: "new" }
  | { readonly kind: "again"; readonly connection: CredentialConnectionView | SecretConnectionView }

export type CredentialFormBlock =
  | { readonly kind: "server" }
  | { readonly kind: "name" }
  | { readonly kind: "missing"; readonly field: CredentialField }
  | { readonly kind: "pattern"; readonly field: CredentialField }
  | { readonly kind: "consent" }
  | { readonly kind: "services" }

export interface CredentialFormRules {
  readonly identity?: ConnectionIdentity
  readonly fixedServer?: string
  readonly secret?: true
}

export function credentialTargetKey(target: CredentialTarget): string {
  switch (target.kind) {
    case "new":
      return "new"
    case "again":
      return target.connection.id
  }
}

export function emptyCredentialDraft(provider: ConnectionProviderView): CredentialDraft {
  return {
    server: "",
    values: {},
    consent: false,
    label: "",
    services: provider.services.map((service) => service.connectorId),
  }
}

export function credentialDraftOf(
  provider: ConnectionProviderView,
  target: CredentialTarget,
): CredentialDraft {
  const empty = emptyCredentialDraft(provider)
  switch (target.kind) {
    case "new":
      return empty
    case "again":
      return target.connection.method === "credential"
        ? { ...empty, values: { ...target.connection.parameters } }
        : empty
  }
}

export function draftValue(draft: CredentialDraft, key: string): string {
  return Object.hasOwn(draft.values, key) ? (draft.values[key] as string) : ""
}

export function draftServer(
  draft: CredentialDraft,
  target: CredentialTarget,
  fixedServer: string | undefined,
): string {
  switch (target.kind) {
    case "new":
      return fixedServer ?? draft.server.trim()
    case "again":
      return target.connection.method === "secret" ? "" : target.connection.server
  }
}

export function draftPlainHttp(
  draft: CredentialDraft,
  target: CredentialTarget,
  fixedServer: string | undefined,
): boolean {
  const server = draftServer(draft, target, fixedServer)
  return URL.canParse(server) && credentialServerPlain(server)
}

export function credentialConsentNeeded(
  draft: CredentialDraft,
  target: CredentialTarget,
  fixedServer: string | undefined,
  secret = false,
): boolean {
  return !secret && fixedServer === undefined && draftPlainHttp(draft, target, fixedServer)
}

export function credentialFormBlock(
  draft: CredentialDraft,
  fields: readonly CredentialField[],
  target: CredentialTarget,
  rules: CredentialFormRules = {},
): CredentialFormBlock | undefined {
  if (!rules.secret && draftServer(draft, target, rules.fixedServer) === "") {
    return { kind: "server" }
  }
  for (const field of fields) {
    const value = draftValue(draft, field.key)
    if (value === "") {
      if (credentialFieldRequired(field)) return { kind: "missing", field }
      continue
    }
    if (!credentialPatternMatches(field, value)) return { kind: "pattern", field }
  }
  if (target.kind === "new" && rules.identity === "named" && draft.label.trim() === "") {
    return { kind: "name" }
  }
  if (credentialConsentNeeded(draft, target, rules.fixedServer, rules.secret) && !draft.consent) {
    return { kind: "consent" }
  }
  if (target.kind === "new" && draft.services.length === 0) return { kind: "services" }
  return undefined
}

export function credentialRequestOf(
  draft: CredentialDraft,
  provider: string,
  target: CredentialTarget,
  subject: ConnectorSubject | undefined,
  rules: CredentialFormRules = {},
): CredentialConnectRequest {
  const values = Object.fromEntries(
    Object.entries(draft.values).filter(([, value]) => value !== ""),
  )
  const secret = rules.secret === true
  const plainHttp =
    !secret && credentialConsentNeeded(draft, target, rules.fixedServer)
      ? { plainHttp: true as const }
      : {}
  const label = draft.label.trim()
  const shared = {
    provider,
    values,
    ...plainHttp,
    ...(target.kind === "new" && label !== "" ? { label } : {}),
    ...(subject === undefined ? {} : { subject }),
  }
  switch (target.kind) {
    case "new":
      return {
        ...shared,
        services: draft.services,
        ...(rules.fixedServer === undefined && !secret
          ? { server: draftServer(draft, target, rules.fixedServer) }
          : {}),
      }
    case "again":
      return { ...shared, connectionId: target.connection.id }
  }
}
