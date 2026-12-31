import type { BotEnvironmentProcess } from "@loutres/dsh-bot-core/capabilities"
import { AgentUnavailableError, createRpcClient, type RpcClientDeps } from "../../../vm-agent"
import { createPhoneClient } from "./client"
import type { PhoneConnection, PhoneConnections, PhoneRole } from "./contract"

const PHONE_AGENT = "phone"
const MAX_LINE_BYTES = 32 << 20

export interface ProcessStart {
  readonly argv: readonly string[]
  readonly env: Readonly<Record<string, string>>
}

export interface PhoneAgentsDeps extends RpcClientDeps {
  readonly python: string
  readonly adb: string
  readonly script: string
  readonly helper: string
  readonly env: Readonly<Record<string, string>>
  start(process: ProcessStart): BotEnvironmentProcess
}

export interface PhoneAgents extends PhoneConnections {
  close(): Promise<void>
}

interface Running extends PhoneConnection {
  readonly serial: string
  readonly done: Promise<unknown>
}

async function* untilItEnds(process: BotEnvironmentProcess): AsyncIterable<Uint8Array> {
  yield* process.stdout
  const { exitCode, signal } = await process.done
  const said = process.stderr().trim().split("\n").slice(-3).join("; ")
  const how = signal === null ? `exit ${exitCode}` : signal
  throw new AgentUnavailableError(PHONE_AGENT, `it ended (${how})${said === "" ? "" : `: ${said}`}`)
}

export function createPhoneAgents(deps: PhoneAgentsDeps): PhoneAgents {
  const running = new Map<string, Running>()
  let started = 0
  let closed = false

  const begin = (key: string, serial: string): Running => {
    const process = deps.start({
      argv: [
        ...[deps.python, "-E", "-s", "-B", deps.script],
        ...["--adb", deps.adb, "--serial", serial, "--helper", deps.helper],
      ],
      env: deps.env,
    })
    const rpc = createRpcClient({ stdin: process.stdin, stdout: untilItEnds(process) }, deps, {
      agent: PHONE_AGENT,
      maxLineBytes: MAX_LINE_BYTES,
    })
    started += 1
    const agent: Running = {
      device: createPhoneClient(rpc, PHONE_AGENT),
      epoch: `${key}#${started}`,
      serial,
      done: process.done,
      stop() {
        forget()
        process.terminate()
      },
    }
    const forget = () => {
      if (running.get(key) === agent) running.delete(key)
    }
    void rpc.closed.then(() => agent.stop())
    return agent
  }

  return {
    of(phoneId, serial, role: PhoneRole) {
      if (closed) throw new Error("the phone service is closed")
      const key = `${phoneId}/${role}`
      const known = running.get(key)
      if (known?.serial === serial) return known
      known?.stop()
      const agent = begin(key, serial)
      running.set(key, agent)
      return agent
    },
    async close() {
      closed = true
      const agents = [...running.values()]
      for (const agent of agents) agent.stop()
      await Promise.all(agents.map((agent) => agent.done))
    },
  }
}
