import type { BotSecretConnectionProvider } from "../../connector-contract"
import { credentialFieldRequired, credentialPatternMatches } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { SecretBytes } from "../../vault-contract"
import { type CompleteSignIn, namedAccountName } from "./complete-signin"
import type { SecretValueRecords, SecretValues } from "./credential-records"
import type { ConnectionRecord } from "./domain"
import { parseSignInRequest, type SignInRequestDeps } from "./sign-in-request"

export interface SecretSignInDeps extends SignInRequestDeps {
  complete: CompleteSignIn
  records: Pick<SecretValueRecords, "write" | "remove">
}

export type SecretConnectOutcome =
  | { readonly connected: true; readonly record: ConnectionRecord }
  | { readonly connected: false; readonly reason: ConnectorText }

export interface SecretSignIn {
  connect(request: unknown): Promise<SecretConnectOutcome>
}

const CONTROL_CHARACTER = /\p{Cc}/u

function valuesOf(provider: BotSecretConnectionProvider<unknown>, input: unknown): SecretValues {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("the values must be an object")
  }
  const given = input as Record<string, unknown>
  const declared = new Map(provider.fields.map((field) => [field.key, field]))
  for (const [key, value] of Object.entries(given)) {
    const field = declared.get(key)
    if (field === undefined) throw new Error(`"${key}" is not a field of ${provider.name}`)
    if (typeof value !== "string") throw new Error(`the field "${field.label.en}" must be text`)
  }
  const values: Record<string, SecretBytes> = {}
  const encoder = new TextEncoder()
  for (const field of provider.fields) {
    const value = Object.hasOwn(given, field.key) ? (given[field.key] as string) : ""
    const name = field.label.en
    if (value === "") {
      if (credentialFieldRequired(field)) throw new Error(`the field "${name}" is required`)
      continue
    }
    if (value.length > field.maxLength) {
      throw new Error(`the field "${name}" is longer than ${field.maxLength} characters`)
    }
    if (CONTROL_CHARACTER.test(value)) {
      throw new Error(`the field "${name}" has control characters`)
    }
    if (!credentialPatternMatches(field, value)) {
      throw new Error(`the field "${name}" does not match its pattern`)
    }
    values[field.key] = SecretBytes.from(encoder.encode(value))
  }
  return values
}

export function createSecretSignIn(deps: SecretSignInDeps): SecretSignIn {
  return {
    async connect(input) {
      const request = parseSignInRequest(input, deps, {
        kind: "secret",
        extraKeys: ["values"],
      })
      const provider = request.provider as BotSecretConnectionProvider<unknown>
      const { existing } = request
      if (existing !== undefined && existing.authority.kind !== "secret") {
        throw new Error("this connection does not keep secret values")
      }
      const name = namedAccountName(request.label, existing)
      const values = valuesOf(provider, request.extra.values)
      const record = await deps.complete({
        provider: provider.id,
        account: { kind: "named", name },
        authority: { kind: "secret" },
        ...(existing === undefined ? {} : { connectionId: existing.id }),
        ...(request.label === undefined ? {} : { label: request.label }),
        suggestedLabel: name,
        ...(request.subject === undefined ? {} : { subject: request.subject }),
        services: (previous) =>
          existing !== undefined && previous !== undefined
            ? previous.services
            : [...new Set([...(previous?.services ?? []), ...request.services])],
        secrets: {
          keep: (connectionId) => deps.records.write(connectionId, values),
          drop: (connectionId) => deps.records.remove(connectionId),
        },
      })
      return { connected: true, record }
    },
  }
}
