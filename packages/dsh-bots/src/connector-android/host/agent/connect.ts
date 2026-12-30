import type { BotEnvironment } from "@loutres/dsh-bot-core/capabilities"
import { createRpcClient, type RpcClientDeps, type VmUser } from "../../../vm-agent"
import type { AndroidDevice } from "../device/contract"
import { agentSocket } from "../vm/layout"
import { createAgentDevice } from "./client"
import { ANDROID_AGENT } from "./protocol"

const MAX_AGENT_LINE_BYTES = 32 << 20

export interface AgentConnection {
  readonly device: AndroidDevice
  readonly ended: Promise<unknown>
  close(): void
}

export async function connectAgent(
  environment: BotEnvironment,
  user: VmUser,
  signal: AbortSignal,
  deps: RpcClientDeps,
): Promise<AgentConnection> {
  const process = await environment.spawn({
    argv: ["socat", "-b65536", "-", `UNIX-CONNECT:${agentSocket(user)}`],
    signal,
  })
  const rpc = createRpcClient(process, deps, {
    agent: ANDROID_AGENT,
    maxLineBytes: MAX_AGENT_LINE_BYTES,
  })
  const device = createAgentDevice(rpc)
  try {
    await device.status(signal)
  } catch (error) {
    process.terminate()
    const relay = process.stderr().trim()
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(relay === "" ? reason : `${reason} (${relay.split("\n").slice(-2).join("; ")})`)
  }
  return {
    device,
    ended: Promise.race([process.done, rpc.closed]),
    close: () => process.terminate(),
  }
}
