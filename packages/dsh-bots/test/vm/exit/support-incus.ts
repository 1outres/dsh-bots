import type {
  IncusClient,
  IncusDevice,
  IncusInstance,
} from "../../../src/vm/host/backend/incus/client"
import { incusWith } from "../support/incus"

export const EXIT_PROJECT: Readonly<Record<string, string>> = {
  restricted: "true",
  "user.dsh-bots.pool": "dsh",
  "user.dsh-bots.network": "dsh-bots",
  "user.dsh-bots.exit-networks": "dshx-1,dshx-2,dshx-3",
  "user.dsh-bots.phone-networks": "dshp-41,dshp-42",
  "user.dsh-bots.exit-rules": "dshx-1,dshx-2,dshx-3,dshp-41,dshp-42",
}

type Devices = Readonly<Record<string, IncusDevice>>

export function exitIncus(methods: Partial<IncusClient> = {}) {
  const instances = new Map<string, IncusInstance>()
  const project: Record<string, string> = { ...EXIT_PROJECT }
  const log: string[] = []
  const plugged = new Map<string, number>()
  let nextMac = 0
  const withMacs = (config: Readonly<Record<string, string>>, devices: Devices) => {
    const filled: Record<string, string> = { ...config }
    for (const [name, device] of Object.entries(devices)) {
      if (device.type !== "nic") continue
      nextMac += 1
      filled[`volatile.${name}.hwaddr`] ??=
        `10:66:6a:00:00:${nextMac.toString(16).padStart(2, "0")}`
    }
    return filled
  }
  const add = (change: Partial<IncusInstance> & { readonly name: string }) => {
    const devices = change.devices ?? {}
    const instance: IncusInstance = {
      status: "Stopped",
      ...change,
      devices,
      expanded_devices: devices,
      config: withMacs(change.config ?? {}, devices),
    }
    instances.set(change.name, instance)
    return instance
  }
  const required = (name: string) => {
    const found = instances.get(name)
    if (found === undefined) throw new Error(`the fake Incus has no ${name}`)
    return found
  }
  const client = incusWith({
    server: async () => ({
      auth: "trusted",
      apiExtensions: [],
      serverVersion: "7.0.0",
      drivers: ["qemu"],
    }),
    projectConfig: async () => ({ ...project }),
    poolSpace: async () => 1,
    hasNetwork: async () => true,
    profiles: async () => [],
    instance: async (name) => instances.get(name),
    instances: async () => [...instances.values()],
    alias: async () => "image",
    async create(spec) {
      log.push(`create ${spec.name}`)
      if (instances.has(spec.name)) throw new Error("it exists")
      add({ name: spec.name, config: spec.config, devices: spec.devices })
    },
    async update(name, change) {
      const current = required(name)
      const removed = new Set(change.removedDevices ?? [])
      const kept = Object.entries(current.devices).filter(([device]) => !removed.has(device))
      const devices = { ...Object.fromEntries(kept), ...change.devices }
      log.push(`update ${name}`)
      for (const device of new Set([...Object.keys(current.devices), ...Object.keys(devices)])) {
        const [before, after] = [current.devices[device], devices[device]]
        if (JSON.stringify(before) === JSON.stringify(after)) continue
        plugged.set(`${name}/${device}`, (plugged.get(`${name}/${device}`) ?? 0) + 1)
      }
      add({ ...current, config: { ...current.config, ...change.config }, devices })
    },
    async patchConfig(name, config) {
      const current = required(name)
      instances.set(name, { ...current, config: { ...current.config, ...config } })
    },
    async setState(name, action) {
      log.push(`${action} ${name}`)
      instances.set(name, { ...required(name), status: action === "stop" ? "Stopped" : "Running" })
    },
    async destroy(name) {
      log.push(`destroy ${name}`)
      instances.delete(name)
    },
    networkState: async (name) =>
      name === "dsh-bots"
        ? { mac: "10:66:6a:ff:00:00", ipv4: ["10.240.81.1"] }
        : { mac: `10:66:6a:ff:00:0${name.slice(-1)}`, ipv4: [] },
    ...methods,
  })
  const nicOf = (name: string, device: string): string | undefined => {
    const found = instances.get(name)
    return found?.devices[device] === undefined
      ? undefined
      : `${found.config[`volatile.${device}.hwaddr`]} ${plugged.get(`${name}/${device}`) ?? 0}`
  }
  return { client, instances, project, log, add, required, nicOf }
}
