import type { BotEnvironment } from "@loutres/dsh-bot-core/capabilities"
import {
  type AndroidDevice,
  createAgentDevice,
  createInterrupter,
  createOutlineSource,
  createStillSource,
  type Interrupter,
  type OutlineSource,
  type StillSource,
} from "../../../android-device"
import { createRpcClient, type RpcClientDeps, type VmUser } from "../../../vm-agent"
import { agentSocket } from "../vm/layout"

const ANDROID_AGENT = "android"
const MAX_AGENT_LINE_BYTES = 32 << 20

export interface AgentConnection {
  readonly device: AndroidDevice
  readonly stills: StillSource
  readonly outlines: OutlineSource
  readonly interrupter: Interrupter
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
  const device = createAgentDevice(rpc, ANDROID_AGENT)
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
    stills: createStillSource(rpc, ANDROID_AGENT),
    outlines: createOutlineSource(rpc, ANDROID_AGENT),
    interrupter: createInterrupter(rpc, ANDROID_AGENT),
    ended: Promise.race([process.done, rpc.closed]),
    close: () => process.terminate(),
  }
}
