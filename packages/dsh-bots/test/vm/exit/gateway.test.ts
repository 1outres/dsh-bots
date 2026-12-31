import { inspect } from "node:util"
import { describe, expect, it } from "vitest"
import type {
  ByteChannel,
  ExecRequest,
  IncusClient,
} from "../../../src/vm/host/backend/incus/client"
import { commandRunner } from "../../../src/vm/host/exit/command"
import type {
  CommandAnswer,
  ExitGateway,
  ExitLinks,
  GatewaySetup,
  RunInGateway,
} from "../../../src/vm/host/exit/contract"
import { createExitGateway, GATEWAY_PROGRAM, GatewayError } from "../../../src/vm/host/exit/gateway"
import { parseTunnelConfig } from "../../../src/vm/host/exit/tunnel-config"
import { channelOf, PRIVATE_KEY, PUBLIC_KEY, RELAY_KEY, TUNNEL_TEXT } from "./support"

const config = parseTunnelConfig(TUNNEL_TEXT)
const links: ExitLinks = [{ slot: 1, nicMac: "10:66:6a:00:00:b1", botMac: "10:66:6a:00:00:01" }]
const WIRE_LINKS = [{ slot: 1, nic_mac: "10:66:6a:00:00:b1", bot_mac: "10:66:6a:00:00:01" }]
const setup: GatewaySetup = {
  wanMac: "10:66:6a:00:00:aa",
  tunnel: config,
  links,
}
const OPEN = {
  state: "open",
  rules: "d1",
  public_key: PUBLIC_KEY,
  relay: { address: "192.0.2.1", port: 51820, public_key: RELAY_KEY },
  address: "10.64.1.2",
  links: WIRE_LINKS,
  handshake_age_s: null,
  default_route: "tunnel",
  dhcp: "active",
}
const live = () => new AbortController().signal
const soon = () => AbortSignal.timeout(1000)

function gateway(answer: Partial<CommandAnswer> & { result?: unknown }) {
  const calls: { argv: readonly string[]; stdin: string }[] = []
  const run: RunInGateway = async (argv, stdin) => {
    calls.push({ argv, stdin: new TextDecoder().decode(stdin) })
    const { result, ...rest } = answer
    return {
      code: 0,
      stdout: `${JSON.stringify({ ok: true, result })}\n`,
      stderr: "",
      ...rest,
    }
  }
  return { calls, client: createExitGateway(run, soon) }
}

const failureOf = async (work: Promise<unknown>): Promise<GatewayError> => {
  const error = await work.then(
    () => undefined,
    (thrown: unknown) => thrown,
  )
  if (!(error instanceof GatewayError)) throw new Error(`not a GatewayError: ${String(error)}`)
  return error
}

describe("the gateway's client", () => {
  it("sends the setup on standard input and the key nowhere else", async () => {
    const { calls, client } = gateway({ result: OPEN })
    expect(await client.apply(setup, live())).toMatchObject({
      state: "open",
      publicKey: PUBLIC_KEY,
      handshakeAgeS: null,
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.argv).toEqual([GATEWAY_PROGRAM, "apply"])
    expect(JSON.parse(calls[0]?.stdin as string)).toEqual({
      wan_mac: setup.wanMac,
      tunnel: {
        private_key: PRIVATE_KEY,
        address: "10.64.1.2",
        relay: { address: "192.0.2.1", port: 51820, public_key: RELAY_KEY },
      },
      links: WIRE_LINKS,
    })
  })

  it("reads a locked gateway", async () => {
    const { client } = gateway({ result: { state: "locked", rules: "d0" } })
    expect(await client.status(live())).toEqual({ state: "locked", rules: "d0" })
    const broken = { state: "broken", rules: "d0", reason: "its rules changed" }
    expect(await gateway({ result: broken }).client.status(live())).toEqual(broken)
  })

  it("changes the bots without the key", async () => {
    const { calls, client } = gateway({ result: OPEN })
    await client.setLinks(links, live())
    expect(calls[0]).toEqual({
      argv: [GATEWAY_PROGRAM, "links"],
      stdin: JSON.stringify({ links: WIRE_LINKS }),
    })
  })

  it("leaves an exit without bots to the lock", () => {
    const { client } = gateway({ result: OPEN })
    // @ts-expect-error
    const none: Parameters<typeof client.setLinks>[0] = []
    expect(none).toHaveLength(0)
  })

  it("asks for the exit address and the host's silence", async () => {
    const exit = gateway({ result: { kind: "answered", ip: "198.51.100.7", mullvad: true } })
    expect(await exit.client.probeExit(live())).toEqual({
      kind: "answered",
      ip: "198.51.100.7",
      mullvad: true,
    })
    expect(JSON.parse(exit.calls[0]?.stdin as string)).toEqual({
      url: "https://am.i.mullvad.net/json",
    })
    const host = gateway({ result: { answered: [], passed: ["forward"] } })
    const bridges = [{ slot: 1, mac: "10:66:6a:00:00:ff" }]
    const question = { addresses: ["10.225.2.2"], bridges }
    expect(await host.client.probeHost(question, live())).toEqual({
      asked: ["10.225.2.2"],
      answered: [],
      passed: ["forward"],
    })
    expect(JSON.parse(host.calls[0]?.stdin as string)).toEqual({
      addresses: ["10.225.2.2"],
      bridges,
    })
  })

  it("fails with the gateway's own code", async () => {
    const stdout = JSON.stringify({ ok: false, error: { code: "no_nic", message: "no such NIC" } })
    const error = await failureOf(gateway({ stdout }).client.status(live()))
    expect(error).toMatchObject({ code: "no_nic", message: "the exit gateway failed: no such NIC" })
  })

  it.each([
    ["a non-zero exit", { code: 1, stdout: "", stderr: "Traceback" }],
    ["text that is not JSON", { stdout: "hello" }],
    ["an unknown state", { result: { state: "half" } }],
    ["a missing field", { result: { ...OPEN, default_route: undefined } }],
  ])("does not accept %s", async (_what, answer) => {
    const error = await failureOf(gateway(answer).client.status(live()))
    expect(error.code).toBe("bad_answer")
  })

  it("never repeats the key, whatever the gateway answers", async () => {
    const answers = [
      { code: 1, stdout: PRIVATE_KEY, stderr: `bad key ${PRIVATE_KEY}` },
      { stdout: `{"${PRIVATE_KEY}"` },
      { stdout: JSON.stringify({ ok: false, error: { code: PRIVATE_KEY, message: PRIVATE_KEY } }) },
      { result: { state: PRIVATE_KEY } },
      { result: { ...OPEN, public_key: 5, [PRIVATE_KEY]: 1 } },
    ]
    for (const answer of answers) {
      const error = await failureOf(gateway(answer).client.apply(setup, live()))
      const shown = `${inspect(error, { depth: null })} ${error.stack} ${JSON.stringify(error)}`
      expect(shown).not.toContain(PRIVATE_KEY.slice(0, 12))
    }
    expect(inspect(setup, { depth: null })).not.toContain(PRIVATE_KEY.slice(0, 12))
    expect(JSON.stringify(setup)).not.toContain(PRIVATE_KEY.slice(0, 12))
  })

  it("does not repeat the key when the run itself fails", async () => {
    const client = createExitGateway(async () => {
      throw new Error(`socket closed after ${PRIVATE_KEY}`)
    }, soon)
    const error = await failureOf(client.apply(setup, live()))
    expect(inspect(error, { depth: null })).not.toContain(PRIVATE_KEY.slice(0, 12))
  })
})

describe("a change that does not finish", () => {
  const changes = [
    ["apply", (client: ExitGateway, signal: AbortSignal) => client.apply(setup, signal)],
    ["links", (client: ExitGateway, signal: AbortSignal) => client.setLinks(links, signal)],
  ] as const

  function breaking(lock: () => Promise<CommandAnswer>) {
    const abort = new AbortController()
    const commands: (string | undefined)[] = []
    const locks: AbortSignal[] = []
    const client = createExitGateway(async (argv, _stdin, signal) => {
      commands.push(argv[1])
      if (argv[1] === "lock") {
        locks.push(signal)
        return lock()
      }
      abort.abort(new Error("cancelled"))
      signal.throwIfAborted()
      throw new Error("not aborted")
    }, soon)
    return { abort, commands, locks, client }
  }
  const locked = async () => ({
    code: 0,
    stdout: JSON.stringify({ ok: true, result: { state: "locked", rules: "d0" } }),
    stderr: "",
  })

  it.each(changes)("is followed by a lock of its own: %s", async (command, change) => {
    const fake = breaking(locked)
    const error = await failureOf(change(fake.client, fake.abort.signal))
    expect(error).toMatchObject({ code: "unreachable" })
    expect(fake.commands).toEqual([command, "lock"])
    expect(fake.locks[0]?.aborted).toBe(false)
  })

  it.each(changes)("says when the lock fails too: %s", async (_command, change) => {
    const fake = breaking(async () => {
      throw new Error("gone")
    })
    const error = await failureOf(change(fake.client, fake.abort.signal))
    expect(error.code).toBe("not_locked")
    expect(error.message).toContain("cancelled")
    expect(error.message).toContain("gone")
  })

  it.each([
    ["is still open", { result: OPEN }],
    ["is broken", { result: { state: "broken", rules: "d1", reason: "its rules changed" } }],
  ])("does not take a lock for one when the gateway %s", async (_what, reply) => {
    const fake = breaking(async () => ({
      code: 0,
      stdout: JSON.stringify({ ok: true, ...reply }),
      stderr: "",
    }))
    const error = await failureOf(fake.client.apply(setup, fake.abort.signal))
    expect(error.code).toBe("not_locked")
  })
})

describe("running a command in a VM through Incus", () => {
  function incus(output: { stdout?: string[]; stderr?: string[]; code?: number }) {
    const stdin = channelOf()
    const requests: { name: string; request: ExecRequest }[] = []
    let destroyed = false
    const channel = (texts: readonly string[] = []): ByteChannel => channelOf(texts).channel
    const client: Pick<IncusClient, "exec"> = {
      async exec(name, request) {
        requests.push({ name, request })
        return {
          stdin: stdin.channel,
          stdout: channel(output.stdout),
          stderr: channel(output.stderr),
          signal: async () => {},
          exitCode: async () => output.code ?? 0,
          destroy: () => {
            destroyed = true
          },
        }
      },
    }
    return { client, stdin, requests, destroyed: () => destroyed }
  }

  it("runs as root, writes the input, closes it and collects the answer", async () => {
    const fake = incus({ stdout: ["he", "llo"], stderr: ["warn"], code: 3 })
    const run = commandRunner(fake.client, "dsh-exit-tokyo")
    const answer = await run(["prog", "x"], new TextEncoder().encode("secret"), live())
    expect(answer).toEqual({ code: 3, stdout: "hello", stderr: "warn" })
    expect(fake.stdin.written).toEqual(["secret"])
    expect(fake.stdin.ended()).toBe(true)
    expect(fake.destroyed()).toBe(true)
    expect(fake.requests).toEqual([
      {
        name: "dsh-exit-tokyo",
        request: { command: ["prog", "x"], user: 0, group: 0, environment: {} },
      },
    ])
  })

  it("stops at too much output", async () => {
    const fake = incus({ stdout: ["x".repeat(1 << 20), "y"] })
    const run = commandRunner(fake.client, "dsh-exit-tokyo")
    await expect(run(["prog"], new Uint8Array(), live())).rejects.toThrow(/too much output/)
    expect(fake.destroyed()).toBe(true)
  })
})
