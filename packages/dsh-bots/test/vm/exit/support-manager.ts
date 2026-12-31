import type { ExitImageState } from "@loutres/dsh-bot-core"
import { createIncusBackend } from "../../../src/vm/host/backend/incus/backend"
import { CONFIG_BOT_ID, CONFIG_OWNER } from "../../../src/vm/host/backend/tags"
import type { RunInGateway } from "../../../src/vm/host/exit/contract"
import { createExitManager } from "../../../src/vm/host/exit/manager"
import { botExitNic, EXIT_TAG, gatewayNameOf } from "../../../src/vm/host/exit/nics"
import { PrivateKey } from "../../../src/vm/host/exit/private-key"
import { publicKeyOf } from "../../../src/vm/node/wireguard-key"
import { DIRECT_NIC, PRIVATE_KEY, TUNNEL_TEXT } from "./support"
import { fakeGateway } from "./support-gateway"
import { exitIncus } from "./support-incus"
import { fakeRecords, routeRecord } from "./support-records"

export const OTHER_KEY = "yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk="
export const OTHER_TEXT = TUNNEL_TEXT.replace(PRIVATE_KEY, OTHER_KEY)
export const publicOf = (text: string) => {
  const key = PrivateKey.parse(text)
  if (key === undefined) throw new Error("not a key")
  return publicKeyOf(key)
}

export function setup() {
  const gateways = new Map<string, ReturnType<typeof fakeGateway>>()
  const incus = exitIncus()
  const { records, exits, routes } = fakeRecords()
  const secrets = new Map<string, string>()
  const logs: string[] = []
  const usable: string[] = []
  const clock = { now: 1000 }
  const backend = createIncusBackend({
    incus: incus.client,
    project: "dsh-bots",
    origin: "custom",
    uploadTimeoutMs: 1,
  })
  const gatewayOf = (exitId: string) => {
    const found = gateways.get(exitId) ?? fakeGateway(publicOf)
    gateways.set(exitId, found)
    return found
  }
  const host = backend.exits
  if (host === undefined) throw new Error("no exits")
  let ids = 0
  const awakeAt = new Map<string, number>()
  const slowBoot = (exitId: string, ms: number) => {
    const name = gatewayNameOf(exitId)
    const setState = incus.client.setState.bind(incus.client)
    incus.client.setState = async (vm, action, signal) => {
      await setState(vm, action, signal)
      if (vm !== name) return
      gatewayOf(exitId).set({ state: "locked", rules: "lock" })
      if (action === "start") awakeAt.set(name, clock.now + ms)
    }
  }
  const runnerOf = (exitId: string): RunInGateway => {
    const gateway = gatewayOf(exitId)
    return async (argv, stdin, signal) => {
      if (clock.now < (awakeAt.get(gatewayNameOf(exitId)) ?? 0)) {
        throw new Error("VM agent isn't currently running")
      }
      const { devices, config } = incus.required(gatewayNameOf(exitId))
      gateway.hasNics(
        new Set(Object.keys(devices).map((device) => config[`volatile.${device}.hwaddr`] ?? "")),
      )
      return gateway.run(argv, stdin, signal)
    }
  }
  const place = { now: "here" }
  const image: { state: ExitImageState; asked: number; wait?: Promise<void> } = {
    state: "ready",
    asked: 0,
  }
  let reachable = true
  let supported = true
  const { exits: _, ...without } = backend
  const open = () => {
    const manager = createExitManager(
      { owner: "me", image: "dsh-bot-exit" },
      {
        backend: async () => {
          if (!reachable) throw new Error("the VM host is away")
          if (!supported) return without
          return { ...backend, exits: { ...host, runner: runnerOf } }
        },
        records,
        secretOf: (exitId, publicKey) => {
          const slot = `${exitId} ${publicKey}`
          return {
            read: async () => secrets.get(slot),
            write: async (secret) => void secrets.set(slot, secret),
            clear: async () => void secrets.delete(slot),
          }
        },
        image: {
          state: async () => image.state,
          async ready() {
            image.asked += 1
            await image.wait
            if (image.state === "missing") throw new Error("there is no image for the exits")
            image.state = "ready"
          },
        },
        publicKeyOf,
        newId: () => `vpn-${++ids}`,
        sleep: async (ms) => {
          clock.now += ms
        },
        now: () => clock.now,
        place: async () => place.now,
        log: (message) => logs.push(message),
        signal: new AbortController().signal,
      },
    )
    manager.onStandingChange((exitId) => usable.push(exitId))
    return manager
  }
  const bot = (botId: string, network?: string, exitId = "vpn-1") =>
    incus.add({
      name: `dsh-bot-${botId}`,
      config: {
        [CONFIG_BOT_ID]: botId,
        [CONFIG_OWNER]: "me",
        ...(network === undefined ? {} : { [EXIT_TAG]: exitId }),
      },
      devices: { eth0: network === undefined ? DIRECT_NIC : botExitNic(network) },
    })
  const uses = (botId: string, exitId = "vpn-1") =>
    routes.set(botId, routeRecord({ kind: "exit", exitId }))
  return {
    manager: open(),
    open,
    incus,
    records,
    exits,
    routes,
    secrets,
    logs,
    usable,
    clock,
    gatewayOf,
    bot,
    uses,
    place,
    image,
    backend,
    slowBoot,
    unsupported: () => {
      supported = false
    },
    away: (value: boolean) => {
      reachable = !value
    },
  }
}

export const live = () => new AbortController().signal

export async function withExit() {
  const s = setup()
  await s.manager.add({ label: "Tokyo", config: TUNNEL_TEXT })
  await s.manager.check()
  return s
}

export async function withBot(botId = "a1") {
  const s = await withExit()
  s.uses(botId)
  s.bot(botId)
  await s.manager.reserve("vpn-1", botId, live())
  const address = await s.manager.open("vpn-1", live())
  return { ...s, address }
}

export const slotOf = (privateKey: string, exitId = "vpn-1") => `${exitId} ${publicOf(privateKey)}`
