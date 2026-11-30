import type {
  BotManagedConnectionProvider,
  ManagedAccount,
  ManagedAnswer,
  ManagedSignInOutcome,
  ManagedSignInSession,
  ManagedSignInTurn,
} from "../../connector-contract"
import {
  type ConnectionAccount,
  type ConnectionAttemptDetail,
  type ConnectionAttemptView,
  MANAGED_ATTEMPT_FAILED,
  MAX_SIGN_IN_FIELD_LENGTH,
  type ManagedSignInField,
  type ManagedSignInStep,
} from "../../shared/connections"
import type { ConnectorJson, ConnectorText } from "../../shared/connectors"
import { SecretBytes } from "../../vault-contract"
import type { CompleteSignIn } from "./complete-signin"
import { type ConnectionRecord, MAX_REFERENCE_LENGTH } from "./domain"
import {
  ATTEMPT_TTL_MS,
  createSignInAttempts,
  isLiveAttempt,
  type SignInAttempt,
} from "./sign-in-attempts"
import { parseSignInRequest, type SignInRequestDeps } from "./sign-in-request"
import { messageOf, notReadyReason } from "./texts"

export interface ManagedSignInDeps extends SignInRequestDeps {
  complete: CompleteSignIn
  newAttemptId(): string
  now(): number
  later(ms: number, work: () => void): () => void
  deadline(ms: number): AbortSignal
  warn(message: string): void
}

export interface ManagedSignIns {
  begin(request: unknown): Promise<ConnectionAttemptView>
  submit(attemptId: unknown, stepId: unknown, answer: unknown): Promise<ConnectionAttemptView>
  cancel(attemptId: unknown): Promise<ConnectionAttemptView>
  cancelFor(connectionId: string): void
  detail(attemptId: unknown): ConnectionAttemptDetail
  attempts(): readonly ConnectionAttemptView[]
  subscribe(listener: () => void): () => void
  dispose(): void
}

const DISCONNECTED: ConnectorText = {
  en: "the connection was disconnected",
  ja: "つながりを切断しました",
}

const BEGIN_TIMEOUT_MS = 60_000
const SUBMIT_TIMEOUT_MS = 120_000
const STEP_ID = /^[a-z][a-z0-9-]{0,63}$/
const FIELD_KEY = /^[a-z][a-zA-Z0-9-]{0,63}$/
const MAX_FIELDS = 16
const MAX_TEXT = 2000

interface ManagedAttempt extends SignInAttempt {
  readonly session: ManagedSignInSession
  readonly controller: AbortController
  readonly providerName: string
  readonly label?: string
  readonly asked: readonly string[]
  step: ManagedSignInStep
  problem?: ConnectorText
  pending?: ManagedAnswer
  completing: boolean
  ended: boolean
}

function textOf(value: unknown, what: string): ConnectorText {
  if (typeof value !== "object" || value === null) throw new Error(`${what} is not text`)
  const { en, ja } = value as { en?: unknown; ja?: unknown }
  if (typeof en !== "string" || en.length > MAX_TEXT) throw new Error(`${what} is not text`)
  if (ja === undefined) return { en }
  if (typeof ja !== "string" || ja.length > MAX_TEXT) throw new Error(`${what} is not text`)
  return { en, ja }
}

function fieldOf(input: unknown, keys: Set<string>): ManagedSignInField {
  if (typeof input !== "object" || input === null) throw new Error("a field is not an object")
  const { key, kind, required, value } = input as Record<string, unknown>
  if (typeof key !== "string" || !FIELD_KEY.test(key) || keys.has(key)) {
    throw new Error("a field key is not a unique field key")
  }
  keys.add(key)
  if (typeof required !== "boolean")
    throw new Error(`the field "${key}" does not say if it is required`)
  if (kind === "secret" || kind === "code") {
    if (value !== undefined) throw new Error(`the field "${key}" is secret and cannot have a value`)
    return { key, kind, required }
  }
  if (kind !== "text" && kind !== "email") {
    throw new Error(`the field "${key}" has a kind that is not text, email, secret or code`)
  }
  if (value === undefined) return { key, kind, required }
  if (typeof value !== "string" || value.length > MAX_SIGN_IN_FIELD_LENGTH) {
    throw new Error(`the field "${key}" has a value that is not short text`)
  }
  return { key, kind, required, value }
}

function stepOf(input: unknown): ManagedSignInStep {
  if (typeof input !== "object" || input === null) throw new Error("the step is not an object")
  const { kind, id } = input as { kind?: unknown; id?: unknown }
  if (typeof id !== "string" || !STEP_ID.test(id)) throw new Error("the step id is not a step id")
  if (kind === "open-url") {
    const { url } = input as { url?: unknown }
    if (typeof url !== "string") throw new Error("the step has no URL")
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      throw new Error("the step URL is not a URL")
    }
    if (parsed.protocol !== "https:") throw new Error("the step URL is not https")
    return { kind, id, url }
  }
  if (kind !== "form") throw new Error("the step kind is not form or open-url")
  const { fields } = input as { fields?: unknown }
  if (!Array.isArray(fields) || fields.length === 0 || fields.length > MAX_FIELDS) {
    throw new Error(`a form step has 1 to ${MAX_FIELDS} fields`)
  }
  const keys = new Set<string>()
  return { kind, id, fields: fields.map((field: unknown) => fieldOf(field, keys)) }
}

function isJson(value: unknown, depth = 0): value is ConnectorJson {
  if (depth > 32) return false
  if (value === null || typeof value === "string" || typeof value === "boolean") return true
  if (typeof value === "number") return Number.isFinite(value)
  if (Array.isArray(value)) return value.every((item) => isJson(item, depth + 1))
  if (typeof value !== "object") return false
  return Object.values(value).every((item) => isJson(item, depth + 1))
}

function accountOf(input: unknown): ConnectionAccount {
  if (typeof input !== "object" || input === null) throw new Error("the provider gave no account")
  const { subject, email, displayName } = input as Record<string, unknown>
  if (typeof subject !== "string" || subject === "") {
    throw new Error("the provider gave an account without a subject")
  }
  if (email !== undefined && typeof email !== "string") {
    throw new Error("the provider gave an email that is not text")
  }
  if (displayName !== undefined && typeof displayName !== "string") {
    throw new Error("the provider gave a name that is not text")
  }
  return {
    subject,
    ...(email === undefined ? {} : { email }),
    ...(displayName === undefined ? {} : { displayName }),
  }
}

function referenceOf(input: unknown): ConnectorJson {
  if (!isJson(input)) throw new Error("the provider gave a reference that is not JSON")
  if (JSON.stringify(input).length > MAX_REFERENCE_LENGTH) {
    throw new Error(`the provider gave a reference longer than ${MAX_REFERENCE_LENGTH} characters`)
  }
  return input
}

function turnOf(input: unknown): ManagedSignInTurn {
  if (typeof input !== "object" || input === null) throw new Error("the provider gave no answer")
  const turn = input as Record<string, unknown>
  switch (turn.kind) {
    case "step":
      return {
        kind: "step",
        step: stepOf(turn.step),
        ...(turn.problem === undefined ? {} : { problem: textOf(turn.problem, "the problem") }),
      }
    case "done":
      return {
        kind: "done",
        account: accountOf(turn.account),
        reference: referenceOf(turn.reference),
      }
    case "failed":
      return { kind: "failed", reason: textOf(turn.reason, "the reason") }
    default:
      throw new Error("the provider gave an answer that is not step, done or failed")
  }
}

function sessionProblem(session: unknown): string | undefined {
  if (typeof session !== "object" || session === null) return "it gave no session"
  const { submit, end } = session as { submit?: unknown; end?: unknown }
  if (typeof submit !== "function") return "its session has no submit"
  if (typeof end !== "function") return "its session has no end"
  return undefined
}

function wipeAnswer(answer: ManagedAnswer | undefined) {
  if (answer === undefined) return
  for (const secret of Object.values(answer.secrets)) secret.wipe()
}

function answerOf(step: ManagedSignInStep, input: unknown): ManagedAnswer {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("the answer must be an object")
  }
  const { values, ...rest } = input as Record<string, unknown>
  const [unknownKey] = Object.keys(rest)
  if (unknownKey !== undefined) throw new Error(`"${unknownKey}" is not part of an answer`)
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    throw new Error("the answer values must be an object")
  }
  const given = values as Record<string, unknown>
  const fields = step.kind === "form" ? step.fields : []
  const declared = new Set(fields.map((field) => field.key))
  for (const [key, value] of Object.entries(given)) {
    if (!declared.has(key)) throw new Error(`"${key}" is not a field of this step`)
    if (typeof value !== "string") throw new Error(`the field "${key}" must be text`)
    if (value.length > MAX_SIGN_IN_FIELD_LENGTH) {
      throw new Error(`the field "${key}" is longer than ${MAX_SIGN_IN_FIELD_LENGTH} characters`)
    }
  }
  for (const field of fields) {
    if (field.required && (given[field.key] === undefined || given[field.key] === "")) {
      throw new Error(`the field "${field.key}" is required`)
    }
  }
  const text: Record<string, string> = {}
  const secrets: Record<string, SecretBytes> = {}
  const encoder = new TextEncoder()
  for (const field of fields) {
    const value = given[field.key]
    if (typeof value !== "string") continue
    if (field.kind === "secret" || field.kind === "code") {
      secrets[field.key] = SecretBytes.from(encoder.encode(value))
    } else {
      text[field.key] = value
    }
  }
  return { text, secrets }
}

function publicView(view: ConnectionAttemptView): ConnectionAttemptView {
  return view.state.kind === "failed"
    ? { ...view, state: { ...view.state, reason: MANAGED_ATTEMPT_FAILED } }
    : view
}

export function createManagedSignIns(deps: ManagedSignInDeps): ManagedSignIns {
  let disposed = false
  const endSession = (session: ManagedSignInSession, name: string, outcome: ManagedSignInOutcome) =>
    Promise.resolve()
      .then(() => session.end(outcome))
      .catch((error: unknown) => {
        deps.warn(`bot-core: ${name} could not end a sign-in (${outcome}): ${messageOf(error)}`)
      })
  const end = (attempt: ManagedAttempt, outcome: ManagedSignInOutcome) => {
    if (attempt.ended) return
    attempt.ended = true
    wipeAnswer(attempt.pending)
    delete attempt.pending
    attempt.controller.abort()
    void endSession(attempt.session, attempt.providerName, outcome)
  }
  const attempts = createSignInAttempts<ManagedAttempt>({
    expires: (attempt) => !attempt.completing && isLiveAttempt(attempt.view),
    expired: (attempt) => end(attempt, "stopped"),
    now: deps.now,
    later: deps.later,
  })
  const require = (attemptId: unknown) => {
    const attempt = typeof attemptId === "string" ? attempts.get(attemptId) : undefined
    if (attempt === undefined) throw new Error("no such sign-in")
    return attempt
  }
  const fail = (attempt: ManagedAttempt, reason: ConnectorText) => {
    attempts.settle(attempt, { kind: "failed", reason, at: deps.now() })
  }
  const stop = (attempt: ManagedAttempt, reason: ConnectorText) => {
    if (attempt.completing || !isLiveAttempt(attempt.view)) return
    end(attempt, "stopped")
    fail(attempt, reason)
  }
  const cancelled = (attempt: ManagedAttempt) => {
    if (attempt.completing || !isLiveAttempt(attempt.view)) return
    end(attempt, "stopped")
    attempts.settle(attempt, { kind: "cancelled", at: deps.now() })
  }
  const current = (attempt: ManagedAttempt, stepId: string) => {
    const { state } = attempt.view
    return (
      !disposed &&
      !attempt.ended &&
      attempts.get(attempt.view.id) === attempt &&
      state.kind === "submitting" &&
      state.stepId === stepId
    )
  }
  const accountOfRecord = (record: ConnectionRecord): ManagedAccount => {
    if (record.authority.kind !== "managed") {
      throw new Error("this connection does not sign in through its provider")
    }
    return {
      connectionId: record.id,
      subject: record.account.subject,
      reference: record.authority.reference,
    }
  }
  const finish = async (
    attempt: ManagedAttempt,
    turn: Extract<ManagedSignInTurn, { kind: "done" }>,
  ) => {
    attempt.completing = true
    let record: ConnectionRecord
    try {
      record = await deps.complete({
        provider: attempt.view.provider,
        account: turn.account,
        authority: { kind: "managed", reference: turn.reference },
        ...(attempt.view.connectionId === undefined
          ? {}
          : { connectionId: attempt.view.connectionId }),
        ...(attempt.label === undefined ? {} : { label: attempt.label }),
        ...(attempt.view.botId === undefined ? {} : { botId: attempt.view.botId }),
        services: (previous) =>
          attempt.view.connectionId !== undefined && previous !== undefined
            ? previous.services
            : [...new Set([...(previous?.services ?? []), ...attempt.asked])],
      })
    } catch (error) {
      attempt.completing = false
      end(attempt, "discarded")
      fail(attempt, { en: messageOf(error) })
      return
    }
    attempt.completing = false
    end(attempt, "kept")
    attempts.settle(attempt, { kind: "connected", connectionId: record.id, at: deps.now() })
  }
  const providerFailed = (
    attempt: ManagedAttempt,
    error: unknown,
    outcome: ManagedSignInOutcome,
  ) => {
    deps.warn(`bot-core: ${attempt.providerName} failed a sign-in: ${messageOf(error)}`)
    end(attempt, outcome)
    fail(attempt, {
      en: `${attempt.providerName} stopped the sign-in with an error`,
      ja: `${attempt.providerName} がエラーでサインインを止めました`,
    })
  }
  const apply = async (attempt: ManagedAttempt, stepId: string, answered: unknown) => {
    if (!current(attempt, stepId)) {
      if (!attempt.ended && (answered as { kind?: unknown } | null)?.kind === "done") {
        end(attempt, "discarded")
      }
      return
    }
    let turn: ManagedSignInTurn
    try {
      turn = turnOf(answered)
    } catch (error) {
      const done = (answered as { kind?: unknown } | null)?.kind === "done"
      providerFailed(attempt, error, done ? "discarded" : "stopped")
      return
    }
    switch (turn.kind) {
      case "step":
        attempt.step = turn.step
        if (turn.problem === undefined) delete attempt.problem
        else attempt.problem = turn.problem
        attempts.move(attempt, { kind: "step", stepId: turn.step.id })
        return
      case "done":
        await finish(attempt, turn)
        return
      case "failed":
        end(attempt, "stopped")
        fail(attempt, turn.reason)
        return
    }
  }

  return {
    async begin(input) {
      if (disposed) throw new Error("bot-core is stopping")
      const request = parseSignInRequest(input, deps, { kind: "managed", extraKeys: [] })
      const provider = request.provider as BotManagedConnectionProvider<unknown>
      const readiness = provider.readiness.read()
      if (readiness.state !== "ready") throw new Error(notReadyReason(provider.name, readiness))
      const again = request.existing === undefined ? undefined : accountOfRecord(request.existing)
      const controller = new AbortController()
      const session: unknown = await provider.signIn.begin(
        again === undefined ? {} : { again },
        AbortSignal.any([controller.signal, deps.deadline(BEGIN_TIMEOUT_MS)]),
      )
      const problem = sessionProblem(session)
      if (problem !== undefined) throw new Error(`${provider.name} gave a bad sign-in: ${problem}`)
      const opened = session as ManagedSignInSession
      if (disposed) {
        await endSession(opened, provider.name, "stopped")
        throw new Error("bot-core is stopping")
      }
      let first: ManagedSignInStep
      try {
        first = stepOf(opened.first)
      } catch (error) {
        await endSession(opened, provider.name, "stopped")
        throw new Error(`${provider.name} gave a bad first step: ${messageOf(error)}`)
      }
      const now = deps.now()
      const attempt: ManagedAttempt = {
        view: {
          id: deps.newAttemptId(),
          provider: provider.id,
          services: request.services,
          ...(request.existing === undefined ? {} : { connectionId: request.existing.id }),
          ...(request.botId === undefined ? {} : { botId: request.botId }),
          startedAt: now,
          expiresAt: now + ATTEMPT_TTL_MS,
          state: { kind: "step", stepId: first.id },
        },
        session: opened,
        controller,
        providerName: provider.name,
        ...(request.label === undefined ? {} : { label: request.label }),
        asked: request.services,
        step: first,
        completing: false,
        ended: false,
      }
      try {
        attempts.add(attempt)
      } catch (error) {
        await endSession(opened, provider.name, "stopped")
        throw error
      }
      return attempt.view
    },
    async submit(attemptId, stepId, input) {
      const attempt = require(attemptId)
      const { state } = attempt.view
      if (
        attempt.completing ||
        state.kind !== "step" ||
        typeof stepId !== "string" ||
        state.stepId !== stepId
      ) {
        throw new Error("this step of the sign-in is not the current one")
      }
      const answer = answerOf(attempt.step, input)
      attempt.pending = answer
      attempts.move(attempt, { kind: "submitting", stepId })
      let answered: unknown
      try {
        answered = await attempt.session.submit(
          stepId,
          answer,
          AbortSignal.any([attempt.controller.signal, deps.deadline(SUBMIT_TIMEOUT_MS)]),
        )
      } catch (error) {
        wipeAnswer(answer)
        if (current(attempt, stepId)) providerFailed(attempt, error, "stopped")
        return attempt.view
      }
      wipeAnswer(answer)
      if (attempt.pending === answer) delete attempt.pending
      await apply(attempt, stepId, answered)
      return attempt.view
    },
    async cancel(attemptId) {
      const attempt = require(attemptId)
      cancelled(attempt)
      return attempt.view
    },
    cancelFor(connectionId) {
      for (const attempt of attempts.all()) {
        if (attempt.view.connectionId === connectionId) {
          stop(attempt, DISCONNECTED)
        }
      }
    },
    detail(attemptId) {
      const attempt = require(attemptId)
      return isLiveAttempt(attempt.view)
        ? {
            live: true,
            attempt: attempt.view,
            step: attempt.step,
            ...(attempt.problem === undefined ? {} : { problem: attempt.problem }),
          }
        : { live: false, attempt: attempt.view }
    },
    attempts: () => attempts.views().map(publicView),
    subscribe: (listener) => attempts.subscribe(listener),
    dispose() {
      if (disposed) return
      disposed = true
      for (const attempt of attempts.all()) {
        if (!attempt.completing && isLiveAttempt(attempt.view)) end(attempt, "stopped")
      }
      attempts.dispose()
    },
  }
}
