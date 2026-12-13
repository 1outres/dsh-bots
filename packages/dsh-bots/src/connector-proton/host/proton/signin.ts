import type {
  ManagedAnswer,
  ManagedSignIn,
  ManagedSignInSession,
  ManagedSignInTurn,
  SecretBytes,
} from "@loutres/dsh-bot-core"
import { SIGN_IN_STEPS } from "../../shared/proton"
import type { BridgeCalls, BridgeUser, BridgeUserState } from "../bridge/api"
import type { ProtonAccounts } from "./accounts"
import type { LoginEvents } from "./logins"
import { type LoginOutcome, outcomeOf, signinStep, TEXTS } from "./steps"

export interface PendingUndo {
  readonly userId: string
  readonly before: BridgeUserState | undefined
}

export interface ProtonSignInDeps {
  calls(): BridgeCalls | undefined
  readonly accounts: ProtonAccounts
  readonly logins: LoginEvents
  undoLater(undo: PendingUndo): void
  warn(message: string): void
}

export const BUSY = "Another Proton account is signing in now. Finish or cancel that sign-in first."
export const NOT_READY = "Proton Mail Bridge is not ready"

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function sendSecret(
  secret: SecretBytes,
  send: (bytes: Uint8Array) => Promise<void>,
): Promise<void> {
  await secret.use(async (bytes) => {
    const copy = new Uint8Array(bytes)
    try {
      await send(copy)
    } finally {
      copy.fill(0)
    }
  })
}

const named = (user: BridgeUser, username: string) => {
  const given = username.toLowerCase()
  return (
    user.username.toLowerCase() === given ||
    user.addresses.some((address) => address.toLowerCase() === given)
  )
}

export async function undoSignIn(bridge: BridgeCalls, undo: PendingUndo): Promise<void> {
  if (undo.before === "connected") return
  const user = await bridge.user(undo.userId)
  if (user === undefined) return
  if (user.state !== "signed-out") await bridge.logout(undo.userId)
  if (undo.before === undefined) await bridge.removeUser(undo.userId)
}

export function createProtonSignIn(deps: ProtonSignInDeps): ManagedSignIn {
  let busy = false
  const bridge = (): BridgeCalls => {
    const calls = deps.calls()
    if (calls === undefined) throw new Error(NOT_READY)
    return calls
  }
  return {
    async begin(request) {
      if (busy) throw new Error(BUSY)
      bridge()
      busy = true
      const before = deps.accounts.states()
      let username = ""
      let password: SecretBytes | undefined
      let loginStarted = false
      let added: PendingUndo | undefined
      let ended = false

      const abortLogin = async () => {
        if (!loginStarted) return
        loginStarted = false
        const calls = deps.calls()
        if (calls === undefined) return
        await calls.loginAbort(username).catch((error: unknown) => {
          deps.warn(
            `bot-connector-proton: could not abort a sign-in in Bridge: ${messageOf(error)}`,
          )
        })
      }

      const undo = async (user: PendingUndo) => {
        if (user.before === undefined) deps.accounts.drop(user.userId)
        const calls = deps.calls()
        try {
          if (calls === undefined) throw new Error(NOT_READY)
          await undoSignIn(calls, user)
        } catch (error) {
          deps.warn(
            `bot-connector-proton: could not undo a sign-in in Bridge, it is tried again when Bridge is back: ${messageOf(error)}`,
          )
          deps.undoLater(user)
        }
      }

      const ask = async (send: () => Promise<void>, signal: AbortSignal): Promise<LoginOutcome> => {
        const waiting = new AbortController()
        const next = deps.logins.next(AbortSignal.any([signal, waiting.signal]))
        next.catch(() => {})
        loginStarted = true
        try {
          await send()
        } catch (error) {
          waiting.abort()
          throw error
        }
        return outcomeOf(await next, username)
      }

      const signedIn = async (userId: string): Promise<ManagedSignInTurn> => {
        loginStarted = false
        const user = await bridge().user(userId)
        if (user === undefined) return { kind: "failed", reason: TEXTS.noUser }
        if (!named(user, username)) {
          deps.warn("bot-connector-proton: Bridge finished a sign-in of another account")
          return { kind: "failed", reason: TEXTS.otherSignIn }
        }
        deps.accounts.put(user)
        const done: PendingUndo = { userId: user.id, before: before.get(user.id) }
        if (request.again !== undefined && request.again.subject !== user.id) {
          await undo(done)
          return { kind: "failed", reason: TEXTS.otherAccount }
        }
        added = done
        return {
          kind: "done",
          account: {
            subject: user.id,
            ...(user.addresses[0] === undefined ? {} : { email: user.addresses[0] }),
            ...(user.username === "" ? {} : { displayName: user.username }),
          },
          reference: { bridgeUserId: user.id },
        }
      }

      const turnOf = async (outcome: LoginOutcome): Promise<ManagedSignInTurn> => {
        switch (outcome.kind) {
          case "step":
            return outcome.problem === undefined
              ? { kind: "step", step: outcome.step }
              : { kind: "step", step: outcome.step, problem: outcome.problem }
          case "failed":
            if (outcome.note !== undefined) deps.warn(`bot-connector-proton: ${outcome.note}`)
            await abortLogin()
            return { kind: "failed", reason: outcome.reason }
          case "signed-in":
            return signedIn(outcome.userId)
        }
      }

      const withPassword = (useHvDetails: boolean) => (bytes: Uint8Array) =>
        bridge().login({
          username,
          password: bytes,
          ...(useHvDetails ? { useHvDetails: true } : {}),
        })

      const answerOf = async (
        stepId: string,
        answer: ManagedAnswer,
        signal: AbortSignal,
      ): Promise<ManagedSignInTurn> => {
        switch (stepId) {
          case SIGN_IN_STEPS.signin: {
            const given = (answer.text.username ?? "").trim()
            const secret = answer.secrets.password
            if (given === "" || secret === undefined || secret.length === 0) {
              return { kind: "step", step: signinStep(given), problem: TEXTS.noEmail }
            }
            await abortLogin()
            username = given
            password?.wipe()
            password = secret.base64()
            const kept = password
            return turnOf(await ask(() => sendSecret(kept.copy(), withPassword(false)), signal))
          }
          case SIGN_IN_STEPS.verify: {
            const kept = password
            if (kept === undefined) return { kind: "step", step: signinStep(username) }
            return turnOf(await ask(() => sendSecret(kept.copy(), withPassword(true)), signal))
          }
          case SIGN_IN_STEPS.code: {
            const code = answer.secrets.code
            if (code === undefined) throw new Error("the answer has no code")
            const encoded = code.base64()
            return turnOf(
              await ask(
                () => sendSecret(encoded, (bytes) => bridge().login2fa({ username, code: bytes })),
                signal,
              ),
            )
          }
          case SIGN_IN_STEPS.mailbox: {
            const secret = answer.secrets.password
            if (secret === undefined) throw new Error("the answer has no mailbox password")
            const encoded = secret.base64()
            return turnOf(
              await ask(
                () =>
                  sendSecret(encoded, (bytes) =>
                    bridge().login2Passwords({ username, password: bytes }),
                  ),
                signal,
              ),
            )
          }
          default:
            throw new Error(`${stepId} is not a step of the Proton sign-in`)
        }
      }

      const session: ManagedSignInSession = {
        first: signinStep(),
        submit: (stepId, answer, signal) => answerOf(stepId, answer, signal),
        async end(outcome) {
          if (ended) return
          ended = true
          password?.wipe()
          password = undefined
          try {
            if (outcome === "discarded" && added !== undefined) await undo(added)
            if (outcome === "stopped") await abortLogin()
          } finally {
            busy = false
          }
        },
      }
      return session
    },
  }
}
