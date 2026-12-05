import {
  type ConnectionProviderView,
  type CredentialConnectionView,
  type CredentialConnectRequest,
  type CredentialField,
  credentialFieldRequired,
  credentialPatternMatches,
  credentialServerPlain,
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
  | { readonly kind: "again"; readonly connection: CredentialConnectionView }

export type CredentialFormBlock =
  | { readonly kind: "server" }
  | { readonly kind: "missing"; readonly field: CredentialField }
  | { readonly kind: "pattern"; readonly field: CredentialField }
  | { readonly kind: "consent" }
  | { readonly kind: "services" }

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
      return { ...empty, values: { ...target.connection.parameters } }
  }
}

export function draftValue(draft: CredentialDraft, key: string): string {
  return Object.hasOwn(draft.values, key) ? (draft.values[key] as string) : ""
}

export function draftServer(draft: CredentialDraft, target: CredentialTarget): string {
  switch (target.kind) {
    case "new":
      return draft.server.trim()
    case "again":
      return target.connection.server
  }
}

export function draftPlainHttp(draft: CredentialDraft, target: CredentialTarget): boolean {
  switch (target.kind) {
    case "new": {
      const server = draftServer(draft, target)
      return URL.canParse(server) && credentialServerPlain(server)
    }
    case "again":
      return credentialServerPlain(target.connection.server)
  }
}

export function credentialFormBlock(
  draft: CredentialDraft,
  fields: readonly CredentialField[],
  target: CredentialTarget,
): CredentialFormBlock | undefined {
  if (draftServer(draft, target) === "") return { kind: "server" }
  for (const field of fields) {
    const value = draftValue(draft, field.key)
    if (value === "") {
      if (credentialFieldRequired(field)) return { kind: "missing", field }
      continue
    }
    if (!credentialPatternMatches(field, value)) return { kind: "pattern", field }
  }
  if (draftPlainHttp(draft, target) && !draft.consent) return { kind: "consent" }
  if (target.kind === "new" && draft.services.length === 0) return { kind: "services" }
  return undefined
}

export function credentialRequestOf(
  draft: CredentialDraft,
  provider: string,
  target: CredentialTarget,
  subject: ConnectorSubject | undefined,
): CredentialConnectRequest {
  const values = Object.fromEntries(
    Object.entries(draft.values).filter(([, value]) => value !== ""),
  )
  const plainHttp = draftPlainHttp(draft, target) ? { plainHttp: true as const } : {}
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
      return { ...shared, services: draft.services, server: draftServer(draft, target) }
    case "again":
      return { ...shared, connectionId: target.connection.id }
  }
}
