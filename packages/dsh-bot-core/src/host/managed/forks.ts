import { createInFlight } from "./in-flight"

export interface MainForks {
  during<T>(botId: string, fork: () => Promise<T>): Promise<T>
  forking(botId: string): boolean
}

export function createMainForks(): MainForks {
  const forks = createInFlight()
  return {
    during: (botId, fork) => forks.during(botId, fork),
    forking: (botId) => forks.has(botId),
  }
}
