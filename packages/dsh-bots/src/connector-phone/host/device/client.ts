import {
  createAgentDevice,
  createInterrupter,
  createOutlineSource,
  createStillSource,
} from "../../../android-device"
import type { RpcClient } from "../../../vm-agent"
import type { PhoneDevice } from "./contract"
import { PHONE_TIMEOUT_MS, phoneChecks } from "./protocol"

export function createPhoneClient(rpc: Pick<RpcClient, "call">, agent: string): PhoneDevice {
  const checks = phoneChecks(agent)
  const ask = (method: keyof typeof PHONE_TIMEOUT_MS, params: object, signal: AbortSignal) =>
    rpc.call(method, params, { timeoutMs: PHONE_TIMEOUT_MS[method], signal })
  return {
    ...createAgentDevice(rpc, agent),
    ...createStillSource(rpc, agent),
    ...createOutlineSource(rpc, agent),
    ...createInterrupter(rpc, agent),
    inspect: async (signal) => checks.inspection(await ask("inspect", {}, signal), "inspect"),
    network: async (signal) => checks.network(await ask("network", {}, signal), "network").network,
    path: async (signal) => checks.path(await ask("path", {}, signal), "path"),
    restrictions: async (signal) =>
      checks.restrictions(await ask("restrictions", {}, signal), "restrictions").restrictions,
    async mark(mark, signal) {
      checks.marked(mark)(await ask("mark", { mark }, signal), "mark")
    },
    online: async (ssid, signal) =>
      checks.network(await ask("online", { ssid }, signal), "online").network,
    offline: async (signal) => checks.network(await ask("offline", {}, signal), "offline").network,
  }
}
