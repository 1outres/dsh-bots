import type {
  ExitLink,
  ExitProbe,
  GatewaySetup,
  GatewayStatus,
  HostProbe,
  RunInGateway,
} from "../../../src/vm/host/exit/contract"

interface Tunnel {
  readonly address: string
  readonly relay: { readonly address: string; readonly port: number; readonly public_key: string }
}

const rulesOf = (links: readonly ExitLink[]) =>
  `open ${links.map((link) => `${link.slot}=${link.botMac}`).join(" ")}`

export function fakeGateway(publicKeyOf: (privateKey: string) => string) {
  let status: GatewayStatus = { state: "locked", rules: "lock" }
  const calls: string[] = []
  const hooks = new Map<string, () => Promise<void>>()
  const bodies: string[] = []
  const answers = {
    exit: { kind: "answered", ip: "198.51.100.7", mullvad: true } as ExitProbe,
    host: { asked: [], answered: [], passed: [] } as HostProbe,
    handshakeAgeS: 1 as number | null,
    fails: new Set<string>(),
    reachable: true,
    deadKeys: new Set<string>(),
    leakingKeys: new Set<string>(),
    nicOf: ({ nicMac }: ExitLink): string | undefined => nicMac,
    hosts: new Map<number, Pick<HostProbe, "answered" | "passed">>(),
  }
  const held = new Map<number, string>()
  const isLoose = (link: ExitLink) => answers.nicOf(link) !== held.get(link.slot)
  const hold = (links: readonly ExitLink[]) => {
    held.clear()
    for (const link of links) {
      const nic = answers.nicOf(link)
      if (nic === undefined) throw new Error("the gateway has no NIC for a link")
      held.set(link.slot, nic)
    }
  }
  const linksOf = (body: { readonly links: readonly Record<string, unknown>[] }) =>
    body.links.map((link) => ({
      slot: link.slot as number,
      nicMac: link.nic_mac as string,
      botMac: link.bot_mac as string,
    }))
  const wire = (value: GatewayStatus) =>
    value.state !== "open"
      ? value
      : {
          state: "open",
          rules: value.rules,
          public_key: value.publicKey,
          relay: {
            address: value.relay.address,
            port: value.relay.port,
            public_key: value.relay.publicKey,
          },
          address: value.address,
          links: value.links.map((link) => ({
            slot: link.slot,
            nic_mac: link.nicMac,
            bot_mac: link.botMac,
          })),
          handshake_age_s: answers.deadKeys.has(value.publicKey) ? null : answers.handshakeAgeS,
          default_route: value.defaultRoute,
          dhcp: value.dhcp,
        }
  const commands: Readonly<Record<string, (body: never) => unknown>> = {
    status() {
      if (status.state === "open" && status.links.some(isLoose)) {
        status = {
          state: "broken",
          rules: status.rules,
          reason: "the MAC of a bot is not fixed",
        }
      }
      return wire(status)
    },
    lock() {
      status = { state: "locked", rules: "lock" }
      return status
    },
    apply(body: { readonly tunnel: Tunnel & { readonly private_key: string }; links: never }) {
      const links = linksOf(body)
      const { relay, address, private_key: key } = body.tunnel
      hold(links)
      status = {
        state: "open",
        rules: rulesOf(links),
        publicKey: publicKeyOf(key),
        relay: { address: relay.address, port: relay.port, publicKey: relay.public_key },
        address,
        links,
        handshakeAgeS: null,
        defaultRoute: "tunnel",
        dhcp: "active",
      }
      return wire(status)
    },
    links(body: { readonly links: never }) {
      if (status.state !== "open") throw new Error("it is not open")
      const links = linksOf(body)
      hold(links)
      status = { ...status, links, rules: rulesOf(links) }
      return wire(status)
    },
    "probe-exit": () =>
      status.state === "open" && answers.leakingKeys.has(status.publicKey)
        ? { kind: "answered", ip: "203.0.113.5", mullvad: false }
        : answers.exit,
    "probe-host"(body: { readonly bridges: readonly { readonly slot: number }[] }) {
      const seen = [
        answers.host,
        ...body.bridges.flatMap(({ slot }) => answers.hosts.get(slot) ?? []),
      ]
      return {
        answered: seen.flatMap((host) => host.answered),
        passed: seen.flatMap((host) => host.passed),
      }
    },
  }
  const run: RunInGateway = async ([, command = ""], stdin) => {
    calls.push(command)
    await hooks.get(command)?.()
    const text = new TextDecoder().decode(stdin)
    bodies.push(text)
    if (!answers.reachable) throw new Error("the agent does not answer")
    if (answers.fails.has(command)) {
      const failure = { ok: false, error: { code: "failed", message: `${command} failed` } }
      return { code: 0, stdout: JSON.stringify(failure), stderr: "" }
    }
    const perform = commands[command]
    if (perform === undefined) throw new Error(`no command ${command}`)
    const result = perform((text === "" ? undefined : JSON.parse(text)) as never)
    return { code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: "" }
  }
  return {
    run,
    calls,
    onCall: (command: string, work: () => Promise<void>) => hooks.set(command, work),
    bodies,
    answers,
    status: () => status,
    set(next: GatewayStatus) {
      status = next
    },
  }
}

export type FakeGateway = ReturnType<typeof fakeGateway>
export type { GatewaySetup }
