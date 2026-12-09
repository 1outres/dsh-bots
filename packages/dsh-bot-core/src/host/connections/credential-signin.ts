import type { BotCredentialConnectionProvider } from "../../connector-contract"
import {
  type ConnectionAccount,
  type CredentialField,
  credentialFieldRequired,
  credentialPatternMatches,
  credentialServerHost,
} from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { SecretBytes } from "../../vault-contract"
import type { SignInAccount } from "./complete-signin"
import { accountDescription, type CompleteSignIn } from "./complete-signin"
import type { CredentialFetch } from "./credential-http"
import { createCredentialHttp } from "./credential-http"
import {
  type CredentialSecretRecords,
  type CredentialSecrets,
  wipeSecrets,
} from "./credential-records"
import { consentProblem, normalizeServer } from "./credential-server"
import { CONTROL_CHARACTER, PRINTABLE_ASCII } from "./credential-text"
import type { ConnectionRecord } from "./domain"
import { accountOf, textOf } from "./provider-answers"
import { parseSignInRequest, type SignInRequest, type SignInRequestDeps } from "./sign-in-request"
import { keyNotCheckedText, messageOf, otherAccountKeyText } from "./texts"

export interface CredentialSignInDeps extends SignInRequestDeps {
  complete: CompleteSignIn
  records: Pick<CredentialSecretRecords, "write" | "remove">
  fetch: CredentialFetch
  deadline(ms: number): AbortSignal
  warn(message: string): void
}

export type CredentialConnectOutcome =
  | { readonly connected: true; readonly record: ConnectionRecord }
  | { readonly connected: false; readonly reason: ConnectorText }

export interface CredentialSignIn {
  connect(request: unknown): Promise<CredentialConnectOutcome>
}

const VERIFY_TIMEOUT_MS = 30_000

interface Entered {
  readonly parameters: Readonly<Record<string, string>>
  readonly secrets: Readonly<Record<string, string>>
}

function enteredOf(provider: BotCredentialConnectionProvider<unknown>, input: unknown): Entered {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("the values must be an object")
  }
  const given = input as Record<string, unknown>
  const declared = new Map<string, CredentialField>(
    provider.fields.map((field) => [field.key, field]),
  )
  for (const [key, value] of Object.entries(given)) {
    const field = declared.get(key)
    if (field === undefined) throw new Error(`"${key}" is not a field of ${provider.name}`)
    if (typeof value !== "string") throw new Error(`the field "${field.label.en}" must be text`)
  }
  const parameters: Record<string, string> = {}
  const secrets: Record<string, string> = {}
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
    switch (field.kind) {
      case "secret":
        if (!PRINTABLE_ASCII.test(value)) {
          throw new Error(`the field "${name}" must be plain ASCII text`)
        }
        secrets[field.key] = value
        break
      case "text":
        parameters[field.key] = value
        break
    }
  }
  return { parameters, secrets }
}

function secretBytesOf(secrets: Readonly<Record<string, string>>): CredentialSecrets {
  const encoder = new TextEncoder()
  return Object.fromEntries(
    Object.entries(secrets).map(([key, value]) => [key, SecretBytes.from(encoder.encode(value))]),
  )
}

type Checked =
  | {
      readonly ok: true
      readonly kind: "verified"
      readonly account: ConnectionAccount
      readonly label?: string
    }
  | { readonly ok: true; readonly kind: "named" }
  | { readonly ok: false; readonly reason: ConnectorText }

function accountNameOf(request: SignInRequest, existing: ConnectionRecord | undefined): string {
  const name = request.label ?? existing?.account.displayName ?? existing?.label
  if (name === undefined) throw new Error("the account needs a name")
  return name
}

function verificationOf(input: unknown, named: boolean): Checked {
  if (typeof input !== "object" || input === null) throw new Error("the provider gave no answer")
  const answer = input as Record<string, unknown>
  if (answer.ok === false) {
    const reason = textOf(answer.reason, "the reason")
    if (reason.en.trim() === "") throw new Error("the provider gave a reason without English")
    return { ok: false, reason }
  }
  if (answer.ok !== true)
    throw new Error("the provider gave an answer whose ok is not true or false")
  if (named) {
    if (answer.account !== undefined) {
      throw new Error("a provider whose accounts are named must not give an account")
    }
    if (answer.label !== undefined) {
      throw new Error("a provider whose accounts are named must not give a label")
    }
    return { ok: true, kind: "named" }
  }
  const account = accountOf(answer.account)
  if (answer.label === undefined) return { ok: true, kind: "verified", account }
  if (typeof answer.label !== "string" || answer.label.trim() === "") {
    throw new Error("the provider gave a label that is not a name")
  }
  return { ok: true, kind: "verified", account, label: answer.label.trim() }
}

async function withinDeadline<T>(work: () => Promise<T>, signal: AbortSignal, name: string) {
  let stop: (() => void) | undefined
  const stopped = new Promise<never>((_, reject) => {
    stop = () => reject(new Error(`${name} did not check the key in time`))
    if (signal.aborted) stop()
    else signal.addEventListener("abort", stop, { once: true })
  })
  try {
    return await Promise.race([work(), stopped])
  } finally {
    if (stop !== undefined) signal.removeEventListener("abort", stop)
  }
}

function requireCredential(
  record: ConnectionRecord,
): Extract<ConnectionRecord["authority"], { kind: "credential" }> {
  const { authority } = record
  switch (authority.kind) {
    case "credential":
      return authority
    case "oauth":
    case "managed":
    case "secret":
      throw new Error("this connection does not connect with a key")
  }
}

export function createCredentialSignIn(deps: CredentialSignInDeps): CredentialSignIn {
  const check = async (
    provider: BotCredentialConnectionProvider<unknown>,
    server: string,
    parameters: Readonly<Record<string, string>>,
    key: SecretBytes,
  ): Promise<Checked | undefined> => {
    const named = provider.identity === "named"
    const sender = createCredentialHttp({
      server,
      scheme: provider.http,
      secret: key.copy(),
      fetch: deps.fetch,
      deadline: deps.deadline,
      rejection: { kind: "verify" },
      warn: deps.warn,
    })
    let answer: unknown
    try {
      const deadline = deps.deadline(VERIFY_TIMEOUT_MS)
      answer = await withinDeadline(
        () => provider.verify({ server, parameters, http: sender.http }, deadline),
        deadline,
        provider.name,
      )
    } catch (error) {
      deps.warn(`bot-core: ${provider.name} could not check a key: ${messageOf(error)}`)
      return undefined
    } finally {
      sender.close()
    }
    return verificationOf(answer, named)
  }

  return {
    async connect(input) {
      const request = parseSignInRequest(input, deps, {
        kind: "credential",
        extraKeys: ["server", "values", "plainHttp"],
      })
      const provider = request.provider as BotCredentialConnectionProvider<unknown>
      const { existing } = request
      const named = provider.identity === "named"
      const fixed = provider.server.kind === "fixed"
      let server: string
      if (fixed) {
        if (request.extra.server !== undefined) {
          throw new Error('"server" is not part of a connection to a fixed server')
        }
        if (request.extra.plainHttp !== undefined) {
          throw new Error('"plainHttp" is not part of a connection to a fixed server')
        }
        server = normalizeServer(provider.server.url)
      } else if (existing === undefined) {
        if (request.extra.server === undefined) {
          throw new Error('"server" is required to connect a new account')
        }
        server = normalizeServer(request.extra.server)
        const consent = consentProblem(server, request.extra.plainHttp)
        if (consent !== undefined) throw new Error(consent)
      } else {
        if (request.extra.server !== undefined) {
          throw new Error('"server" is not part of a key re-entry; connect a new account instead')
        }
        server = requireCredential(existing).server
        const consent = consentProblem(server, request.extra.plainHttp)
        if (consent !== undefined) throw new Error(consent)
      }
      const name = named ? accountNameOf(request, existing) : undefined
      const entered = enteredOf(provider, request.extra.values)
      const secrets = secretBytesOf(entered.secrets)
      try {
        const key = secrets[provider.http.secret]
        if (key === undefined) throw new Error(`the field "${provider.http.secret}" is required`)
        const checked = await check(provider, server, entered.parameters, key)
        if (checked === undefined) {
          return { connected: false, reason: keyNotCheckedText(provider.name) }
        }
        if (!checked.ok) return { connected: false, reason: checked.reason }
        if (named) {
          if (checked.kind !== "named" || name === undefined) {
            throw new Error("the provider named an account of one whose accounts are not named")
          }
          const record = await deps.complete({
            provider: provider.id,
            account: { kind: "named", name },
            authority: { kind: "credential", server, parameters: entered.parameters },
            ...(existing === undefined ? {} : { connectionId: existing.id }),
            ...(request.label === undefined ? {} : { label: request.label }),
            suggestedLabel: name,
            ...(request.subject === undefined ? {} : { subject: request.subject }),
            services: (previous) =>
              existing !== undefined && previous !== undefined
                ? previous.services
                : [...new Set([...(previous?.services ?? []), ...request.services])],
            secrets: {
              keep: (connectionId) => deps.records.write(connectionId, secrets),
              drop: (connectionId) => deps.records.remove(connectionId),
            },
          })
          return { connected: true, record }
        }
        if (checked.kind !== "verified") {
          throw new Error("the provider did not name an account whose accounts are named")
        }
        if (existing !== undefined && checked.account.subject !== existing.account.subject) {
          return {
            connected: false,
            reason: otherAccountKeyText(
              accountDescription(checked.account),
              accountDescription(existing.account),
            ),
          }
        }
        const account: SignInAccount = { kind: "verified", account: checked.account }
        const suggested = `${checked.label ?? checked.account.email ?? checked.account.subject} (${credentialServerHost(server)})`
        const record = await deps.complete({
          provider: provider.id,
          account,
          authority: { kind: "credential", server, parameters: entered.parameters },
          ...(existing === undefined ? {} : { connectionId: existing.id }),
          ...(request.label === undefined ? {} : { label: request.label }),
          suggestedLabel: suggested,
          ...(request.subject === undefined ? {} : { subject: request.subject }),
          services: (previous) =>
            existing !== undefined && previous !== undefined
              ? previous.services
              : [...new Set([...(previous?.services ?? []), ...request.services])],
          secrets: {
            keep: (connectionId) => deps.records.write(connectionId, secrets),
            drop: (connectionId) => deps.records.remove(connectionId),
          },
        })
        return { connected: true, record }
      } finally {
        wipeSecrets(secrets)
      }
    },
  }
}
