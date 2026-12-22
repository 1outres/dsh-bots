import type { BotEnvironmentCapacityState } from "../../shared/environment"
import {
  type BotEnvironmentNeed,
  type BotEnvironmentSpec,
  environmentCapacityShortfallText,
  initialEnvironmentSpec,
} from "../../shared/environment"
import { EnvironmentHostProblemError } from "../../shared/environment-host"
import type { EnvironmentKeeper } from "../environment"

export interface InitialSpecsDeps {
  readonly environment: Pick<EnvironmentKeeper, "current">
}

export interface InitialSpecs {
  capacity(botId: string): Promise<BotEnvironmentCapacityState>
  spec(botId: string, needs: readonly BotEnvironmentNeed[]): Promise<BotEnvironmentSpec>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createInitialSpecs(deps: InitialSpecsDeps): InitialSpecs {
  const read = async (botId: string) => {
    const env = deps.environment.current()
    if (env === undefined) throw new Error("no bot environment is registered")
    return env.capacity(botId)
  }
  return {
    async capacity(botId) {
      try {
        return await read(botId)
      } catch (error) {
        return {
          status: "unavailable",
          reason: messageOf(error),
          ...(error instanceof EnvironmentHostProblemError ? { problem: error.problem } : {}),
        }
      }
    },
    async spec(botId, needs) {
      let allowance: Awaited<ReturnType<typeof read>>
      try {
        allowance = await read(botId)
      } catch (error) {
        throw new Error(`the capacity of the bot's VM could not be read: ${messageOf(error)}`)
      }
      if (allowance.status === "full") throw new Error(allowance.reason)
      const initial = initialEnvironmentSpec(allowance.capacity, needs)
      if (!initial.ok)
        throw new Error(initial.shortfalls.map(environmentCapacityShortfallText).join("; "))
      return initial.spec
    },
  }
}
