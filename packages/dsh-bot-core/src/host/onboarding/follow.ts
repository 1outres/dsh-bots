import type { BotsSnapshot } from "../../shared/bots"
import { storageClosed } from "../storage/lifetime"
import type { OnboardingStore } from "./store"
import { welcomeAfter } from "./welcome"

export interface WelcomeFollowerDeps {
  readonly store: Pick<OnboardingStore, "change" | "subscribe">
  readonly bots: {
    snapshot(): Pick<BotsSnapshot, "bots" | "pending">
    subscribe(listener: () => void): () => void
  }
  now(): number
  warn(message: string): void
}

export function followWelcomeBot(deps: WelcomeFollowerDeps): () => void {
  const settle = () => {
    deps.store
      .change((current) => {
        const welcome = welcomeAfter(current.welcome, deps.bots.snapshot(), deps.now())
        return welcome === current.welcome
          ? current
          : { ...current, welcome, updatedAt: deps.now() }
      })
      .catch((error: unknown) => {
        if (storageClosed(error)) return
        deps.warn(`bot-core: the welcome guide's bot could not be followed: ${String(error)}`)
      })
  }
  const offs = [deps.bots.subscribe(settle), deps.store.subscribe(settle)]
  settle()
  return () => {
    for (const off of offs) off()
  }
}
