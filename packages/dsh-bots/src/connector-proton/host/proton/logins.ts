import type { BridgeLoginEvent } from "../bridge/api"

export interface LoginEvents {
  push(event: BridgeLoginEvent): void
  next(signal: AbortSignal): Promise<BridgeLoginEvent>
}

export class LoginWaitError extends Error {
  override readonly name = "LoginWaitError"
}

export function createLoginEvents(deps: {
  later(work: () => void, ms: number): () => void
  readonly answerMs: number
}): LoginEvents {
  const waiting = new Set<(event: BridgeLoginEvent) => void>()
  return {
    push(event) {
      for (const take of [...waiting]) take(event)
    },
    next(signal) {
      return new Promise((resolve, reject) => {
        const done = () => {
          waiting.delete(take)
          cancel()
          signal.removeEventListener("abort", aborted)
        }
        const take = (event: BridgeLoginEvent) => {
          done()
          resolve(event)
        }
        const aborted = () => {
          done()
          reject(new LoginWaitError("the sign-in was stopped"))
        }
        const cancel = deps.later(() => {
          done()
          reject(new LoginWaitError("Proton Mail Bridge did not answer the sign-in in time"))
        }, deps.answerMs)
        if (signal.aborted) {
          aborted()
          return
        }
        signal.addEventListener("abort", aborted, { once: true })
        waiting.add(take)
      })
    },
  }
}
