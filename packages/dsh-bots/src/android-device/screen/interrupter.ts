import { agentChecks, type RpcClient } from "../../vm-agent"

export const INTERRUPT_TIMEOUT_MS = 20_000

export interface Interrupter {
  interrupt(): Promise<void>
}

export function createInterrupter(rpc: Pick<RpcClient, "call">, agent: string): Interrupter {
  const { boolean, object } = agentChecks(agent)
  const check = object({ idle: boolean })
  return {
    async interrupt() {
      const answer = await rpc.call("interrupt", {}, { timeoutMs: INTERRUPT_TIMEOUT_MS })
      if (!check(answer, "interrupt").idle) {
        throw new Error("the device did not come to rest within 12 s")
      }
    },
  }
}
