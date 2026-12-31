import type { RpcClient } from "../vm-agent"
import type { AndroidDevice } from "./contract"
import { type AgentMethod, type AgentResult, METHOD_TIMEOUT_MS, resultChecks } from "./protocol"

export function createAgentDevice(rpc: Pick<RpcClient, "call">, agent: string): AndroidDevice {
  const results = resultChecks(agent)
  const call = async <M extends AgentMethod>(
    method: M,
    params: object,
    signal: AbortSignal,
  ): Promise<AgentResult<M>> => {
    const answer = await rpc.call(method, params, { timeoutMs: METHOD_TIMEOUT_MS[method], signal })
    return results[method](answer, method) as AgentResult<M>
  }
  return {
    status: (signal) => call("status", {}, signal),
    start: (signal) => call("start", {}, signal),
    tree: (query, signal) => call("tree", query, signal),
    find: (query, signal) => call("find", query, signal),
    input: (input, signal) => call("input", input, signal),
    screenshot: (signal) => call("screenshot", {}, signal),
    launch: (packageName, signal) => call("launch", { package: packageName }, signal),
    install: (path, signal) => call("install", { path }, signal),
    clipboardGet: (limit, signal) => call("clipboard_get", { limit }, signal),
    async clipboardSet(text, signal) {
      await call("clipboard_set", { text }, signal)
    },
  }
}
