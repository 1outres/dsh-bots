import type { ExitPhone, PhonePath } from "@loutres/dsh-bot-core"
import { PhoneDesk } from "../../src/connector-phone/host/desk"
import type {
  PhoneConnections,
  PhoneDevice,
  PhoneInspection,
} from "../../src/connector-phone/host/device/contract"
import type { PhoneSpec } from "../../src/connector-phone/host/inventory"
import type { Pool } from "../../src/connector-phone/host/pool/domain"
import { openPoolStore } from "../../src/connector-phone/host/pool/store"
import { phoneRoutes } from "../../src/connector-phone/host/route"
import { PHONE_HANDOFF } from "../../src/connector-phone/host/wording"
import { HumanControl } from "../../src/handoff"
import { AgentCallError, AgentUnavailableError } from "../../src/vm-agent"

export const P1: PhoneSpec = {
  id: "p1",
  serial: "S1",
  model: "Nothing Phone (3a) Lite",
  ssid: "bot-1",
  vlan: 41,
  mac: "3c:b0:ed:00:00:41",
}
export const P2: PhoneSpec = {
  ...P1,
  id: "p2",
  serial: "S2",
  ssid: "bot-2",
  vlan: 42,
  mac: "3c:b0:ed:00:00:42",
}
export const GUARDED = [
  "no_add_user",
  "no_add_wifi_config",
  "no_config_mobile_networks",
  "no_config_tethering",
  "no_config_wifi",
  "no_user_switch",
  "no_wifi_direct",
]
const LEASE = { address: "10.241.2.10", gateway: "10.241.2.1" }

export function fakeExits() {
  const onExit = new Set<string>()
  const lines = new Map<string, string>()
  const calls: string[] = []
  const listeners = new Set<() => void>()
  const state = { problem: null as string | null, refusal: null as string | null }
  const attached = (phoneId: string) => lines.has(phoneId)
  const path = (botId: string, { phoneId }: ExitPhone): PhonePath => {
    if (!onExit.has(botId)) return { kind: "direct" }
    if (state.problem !== null) return { kind: "closed", reason: state.problem }
    return lines.get(phoneId) === botId
      ? { kind: "open", ...LEASE }
      : { kind: "closed", reason: "it is not connected yet" }
  }
  const usable = (botId: string) => {
    const problem = state.refusal ?? state.problem
    if (onExit.has(botId) && problem !== null) throw new Error(problem)
  }
  return {
    onExit,
    state,
    calls,
    attached,
    changed: () => {
      for (const listener of [...listeners]) listener()
    },
    phones: {
      path,
      async check(botId: string) {
        usable(botId)
      },
      async attach(botId: string, phone: ExitPhone) {
        calls.push(`attach ${phone.phoneId} ${botId} ${phone.vlan} ${phone.mac}`)
        usable(botId)
        lines.set(phone.phoneId, botId)
      },
      attached,
      async detach(phoneId: string) {
        calls.push(`detach ${phoneId}`)
        lines.delete(phoneId)
      },
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
  }
}

const HERE = { package: "com.x", activity: ".Main" }

export class FakePhone {
  connection: PhoneInspection["connection"] = "ready"
  androidId = "a000000000000001"
  markWritten: string | null = null
  airplane = true
  joins: string
  joined: string | null = null
  mac = P1.mac
  addresses: readonly string[] = [LEASE.address]
  gateway: string | null = LEASE.gateway
  restrictions: readonly string[] = GUARDED
  hidesRestrictions = false
  slowRestrictions = false
  finishRestrictions: (() => void) | undefined
  saved: readonly string[]
  sim: "none" | "present" | "unknown" = "none"
  silent = false
  slowOnline = false
  slowInspect = false
  finishInspect: (() => void) | undefined
  failInspect: ((error: Error) => void) | undefined
  failOnline: ((error: Error) => void) | undefined
  refusesOffline = false
  slowOffline = false
  duringNetwork: (() => Promise<unknown>) | undefined
  duringStill: (() => Promise<unknown>) | undefined
  epoch = 1
  stops = 0
  controlStops = 0
  readonly asked: string[] = []
  inspections = 0
  networkReads = 0
  finishInput: (() => void) | undefined
  failInput: ((error: Error) => void) | undefined
  readonly calls: string[] = []

  constructor(ssid: string) {
    this.joins = ssid
    this.saved = [ssid]
  }

  reset() {
    this.androidId = `a00000000000000${Number(this.androidId.slice(-1)) + 1}`
    this.markWritten = null
    this.airplane = false
  }

  stop() {
    this.stops += 1
    this.epoch += 1
    this.failInput?.(new AgentUnavailableError("phone", "it was stopped"))
  }

  stopControl() {
    this.controlStops += 1
    this.failInspect?.(new AgentUnavailableError("phone", "it was stopped"))
    this.failOnline?.(new AgentUnavailableError("phone", "it was stopped"))
  }

  private network() {
    return {
      airplane: this.airplane,
      wifi: !this.airplane,
      ssid: this.airplane ? null : this.joined,
      mobileData: false,
      saved: this.saved,
      sim: this.sim,
    }
  }

  private reachable() {
    if (this.connection !== "ready") throw new Error(`phone_${this.connection}`)
  }

  interrupts = 0
  clipboard = "held"
  secure = false
  clipboardReads = 0

  readonly device: PhoneDevice = {
    interrupt: async () => {
      this.reachable()
      this.interrupts += 1
      this.failInput?.(new AgentCallError("interrupted", "a person stopped this call"))
    },
    network: async () => {
      this.reachable()
      this.asked.push("network")
      this.networkReads += 1
      await this.duringNetwork?.()
      return this.network()
    },
    path: async () => {
      this.reachable()
      this.asked.push("path")
      return this.airplane
        ? { mac: null, addresses: [], gateway: null }
        : { mac: this.mac, addresses: this.addresses, gateway: this.gateway }
    },
    restrictions: async () => {
      this.reachable()
      this.asked.push("restrictions")
      if (this.slowRestrictions) {
        await new Promise<void>((resolve) => {
          this.finishRestrictions = resolve
        })
      }
      if (this.hidesRestrictions) throw new Error("the phone did not list the restrictions")
      return this.restrictions
    },
    inspect: async () => {
      this.asked.push("inspect")
      this.inspections += 1
      if (this.slowInspect) {
        await new Promise<void>((resolve, reject) => {
          this.finishInspect = resolve
          this.failInspect = reject
        })
      }
      return this.connection === "ready"
        ? {
            connection: "ready",
            model: "A001T",
            android: "16",
            androidId: this.androidId,
            mark: this.markWritten,
            battery: 80,
            network: this.network(),
          }
        : { connection: this.connection }
    },
    mark: async (mark) => {
      this.reachable()
      this.calls.push("mark")
      this.markWritten = mark
    },
    online: async (ssid) => {
      this.reachable()
      this.calls.push(`online ${ssid}`)
      if (this.slowOnline) {
        this.airplane = false
        await new Promise<void>((_, reject) => {
          this.failOnline = reject
        })
      }
      if (this.joins !== ssid) throw new Error(`wrong_network: it joined ${this.joins}`)
      this.airplane = false
      this.joined = this.joins
      return this.network()
    },
    offline: async () => {
      this.reachable()
      this.asked.push("offline")
      this.calls.push("offline")
      if (this.slowOffline) await new Promise<never>(() => {})
      if (this.refusesOffline) throw new Error("network_not_closed")
      this.airplane = true
      this.joined = null
      return this.network()
    },
    still: async () => {
      this.reachable()
      this.asked.push("still")
      await this.duringStill?.()
      return {
        state: "running",
        mediaType: "image/jpeg",
        data: "/9j/",
        width: 480,
        height: 1067,
        secure: this.secure,
        screen: { width: 1080, height: 2400 },
      }
    },
    outline: async () => {
      this.reachable()
      this.asked.push("outline")
      return { state: "read", elements: [], omitted: 0 }
    },
    clipboardGet: async (limit) => {
      this.reachable()
      this.clipboardReads += 1
      return { text: this.clipboard.slice(0, limit), length: this.clipboard.length }
    },
    clipboardSet: async (text) => {
      this.reachable()
      this.clipboard = text
    },
    status: async () => {
      this.reachable()
      return {
        state: "running",
        android: "16",
        screen: { width: 1080, height: 2400 },
        foreground: HERE,
      }
    },
    start: async () => {
      this.reachable()
      return { state: "running", started: false }
    },
    tree: async () => ({ snapshot: 1, nodes: 0, tree: "" }),
    find: async () => ({ snapshot: 1, matches: 0, truncated: false, results: "" }),
    input: async (input) => {
      this.calls.push("input")
      if (input.kind === "type") {
        await new Promise<void>((resolve, reject) => {
          this.finishInput = resolve
          this.failInput = reject
        })
      }
      return { foreground: HERE }
    },
    screenshot: async () => {
      throw new Error("not taken")
    },
    launch: async (name) => ({ component: `${name}/.Main`, foreground: HERE }),
    install: async (path) => {
      this.calls.push(`install ${path}`)
      return { changed: [] }
    },
  }
}

export function fakeDesk(
  specs: readonly PhoneSpec[] = [P1],
  phones = new Map<string, FakePhone>(),
) {
  const rows = new Map<string, Pool>()
  const bySerial = (serial: string) => {
    let phone = phones.get(serial)
    if (phone === undefined) {
      const spec = specs.find((candidate) => candidate.serial === serial)
      phone = new FakePhone(spec?.ssid ?? "none")
      phones.set(serial, phone)
    }
    return phone
  }
  const bots = new Map<string, { name: string; on: boolean }>([
    ["b1", { name: "Ada", on: true }],
    ["b2", { name: "Bob", on: true }],
  ])
  const warnings: string[] = []
  const exits = fakeExits()
  let marks = 0
  const phoneOf = (id = "p1") => {
    const spec = specs.find((candidate) => candidate.id === id)
    if (spec === undefined) throw new Error(`no fake phone ${id}`)
    return bySerial(spec.serial)
  }
  const roles: string[] = []
  const connections: PhoneConnections = {
    of: (id, serial, role) => {
      roles.push(role)
      const phone = bySerial(serial)
      const { epoch } = phone
      return {
        device: phone.device,
        epoch: `${id}#${epoch}`,
        stop: () => {
          if (role === "control") phone.stopControl()
          else if (phone.epoch === epoch) phone.stop()
        },
      }
    },
  }
  const start = (inventory = specs) =>
    new PhoneDesk({
      inventory,
      store: openPoolStore(
        {
          get: (key) => rows.get(key),
          async put(key, value) {
            rows.set(key, value)
          },
        },
        { now: () => 7, newMark: () => `abcd-${++marks}` },
      ),
      connections,
      routes: phoneRoutes(exits.phones),
      bots: {
        list: () => [...bots].map(([id, bot]) => ({ id, name: bot.name })),
        on: (id) => bots.get(id)?.on === true,
      },
      warn: (message) => warnings.push(message),
    })
  return { start, bots, warnings, phoneOf, rows, phones, exits, roles }
}

export const sync = async (desk: PhoneDesk) => {
  await Promise.all(await desk.sweep())
}

export const phoneControl = () => new HumanControl(() => 0, PHONE_HANDOFF)

export const signal = () => new AbortController().signal
