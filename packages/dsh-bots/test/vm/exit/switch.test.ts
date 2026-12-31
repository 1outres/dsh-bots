import { describe, expect, it } from "vitest"
import type { IncusInstance } from "../../../src/vm/host/backend/incus/client"
import { AUTOSTART, autostart, botExitNic, EXIT_TAG, rewired } from "../../../src/vm/host/exit/nics"
import {
  runSwitch,
  SWITCH_STAGES,
  type SwitchPorts,
  type SwitchStage,
} from "../../../src/vm/host/exit/switch"
import type { Verdict } from "../../../src/vm/host/exit/verdict"
import { judgeNics } from "../../../src/vm/host/exit/verdict"
import { DIRECT_NIC, instance } from "./support"

const PASS: Verdict = { kind: "pass" }

function fakeHost(fails: Partial<Record<SwitchStage | "halt", "throw" | Verdict>> = {}) {
  let vm: IncusInstance = instance({ config: { [AUTOSTART]: "true" } })
  const starts: string[] = []
  const calls: string[] = []
  const network = () => vm.devices.eth0?.network as string
  const step = (stage: SwitchStage | "halt") => {
    calls.push(stage)
    if (fails[stage] === "throw") throw new Error(`${stage} broke`)
  }
  const verdict = (stage: SwitchStage, normal: () => Verdict) => {
    step(stage)
    const wanted = fails[stage]
    return wanted === undefined || wanted === "throw" ? normal() : wanted
  }
  const stop = () => {
    vm = { ...vm, status: "Stopped" }
  }
  const configure = (on: boolean) => {
    vm = { ...vm, config: { ...vm.config, ...autostart(on).config } }
  }
  const rebootHost = () => {
    vm = { ...vm, status: vm.config[AUTOSTART] === "true" ? "Running" : "Stopped" }
  }
  const ports: SwitchPorts = {
    async disarm() {
      step("disarm")
      configure(false)
    },
    async arm() {
      step("arm")
      configure(true)
    },
    checkRoute: async () => verdict("check-route", () => PASS),
    quiesce: async () => step("quiesce"),
    async stop() {
      step("stop")
      stop()
    },
    async rewire() {
      if (vm.status !== "Stopped") throw new Error("the NIC changed under a running VM")
      step("rewire")
      const change = rewired({ exitId: "tokyo", nic: botExitNic("dshx-1") })
      const devices = { ...vm.devices, ...change.devices }
      vm = {
        ...vm,
        config: { ...vm.config, ...change.config },
        devices,
        expanded_devices: devices,
      }
    },
    verifyWiring: async () => verdict("verify-wiring", () => judgeNics(vm, "dshx-1")),
    async start() {
      starts.push(network())
      vm = { ...vm, status: "Running" }
      step("start")
    },
    checkBot: async () => verdict("check-bot", () => PASS),
    async halt() {
      step("halt")
      stop()
    },
  }
  return { ports, calls, starts, vm: () => vm, rebootHost }
}

const LEAK: Verdict = { kind: "leak", problems: ["another address"] }
const OUTAGE: Verdict = { kind: "outage", problems: ["no handshake"] }
const live = () => new AbortController().signal

describe("moving a bot's VM to an exit", () => {
  it("runs every stage in order and ends with the VM running on the exit", async () => {
    const host = fakeHost()
    expect(await runSwitch(host.ports, live())).toEqual({ kind: "done" })
    expect(host.calls).toEqual([...SWITCH_STAGES])
    expect(host.starts).toEqual(["dshx-1"])
    expect(host.vm()).toMatchObject({
      status: "Running",
      config: { [EXIT_TAG]: "tokyo", [AUTOSTART]: "true" },
    })
  })

  it("leaves the VM as it is when the exit is not ready", async () => {
    for (const failure of ["throw", OUTAGE, LEAK] as const) {
      const host = fakeHost({ "check-route": failure })
      expect(await runSwitch(host.ports, live())).toMatchObject({
        kind: "held",
        stage: "check-route",
        vm: "untouched",
        leak: failure === LEAK,
      })
      expect(host.calls).toEqual(["check-route"])
      expect(host.vm().devices.eth0).toEqual(DIRECT_NIC)
    }
  })

  it("leaves the VM as it is when its autostart cannot be turned off", async () => {
    const host = fakeHost({ disarm: "throw" })
    expect(await runSwitch(host.ports, live())).toMatchObject({ stage: "disarm", vm: "untouched" })
    expect(host.vm().status).toBe("Running")
  })

  const later = SWITCH_STAGES.filter((stage) => stage !== "check-route" && stage !== "disarm")

  it.each(later)("does not come back when the host restarts after %s failed", async (stage) => {
    const host = fakeHost({ [stage]: "throw" })
    await runSwitch(host.ports, live())
    host.rebootHost()
    expect(host.vm().status).toBe("Stopped")
  })

  it("comes back with the host once it passed", async () => {
    const host = fakeHost()
    await runSwitch(host.ports, live())
    host.rebootHost()
    expect(host.vm().status).toBe("Running")
  })

  it.each(later)("keeps the VM stopped when %s fails", async (stage) => {
    const host = fakeHost({ [stage]: "throw" })
    expect(await runSwitch(host.ports, live())).toEqual({
      kind: "held",
      stage,
      reason: `${stage} broke`,
      leak: false,
      vm: "stopped",
    })
    expect(host.vm().status).toBe("Stopped")
    expect(host.starts).not.toContain("dsh-bots")
  })

  it.each([
    ["verify-wiring", LEAK],
    ["check-bot", LEAK],
    ["check-bot", OUTAGE],
  ] as const)("keeps the VM stopped when %s does not pass", async (stage, verdict) => {
    const host = fakeHost({ [stage]: verdict })
    expect(await runSwitch(host.ports, live())).toMatchObject({
      kind: "held",
      stage,
      leak: verdict === LEAK,
      vm: "stopped",
    })
    expect(host.vm().status).toBe("Stopped")
    expect(host.starts).not.toContain("dsh-bots")
  })

  it("says when it could not stop the VM", async () => {
    const host = fakeHost({ "check-bot": LEAK, halt: "throw" })
    expect(await runSwitch(host.ports, live())).toMatchObject({
      vm: "unknown",
      reason: "another address; the VM could not be stopped: halt broke",
    })
  })

  it.each(SWITCH_STAGES)("stops the VM when it is aborted during %s", async (stage) => {
    const abort = new AbortController()
    const host = fakeHost()
    const names = {
      "check-route": "checkRoute",
      disarm: "disarm",
      quiesce: "quiesce",
      stop: "stop",
      rewire: "rewire",
      "verify-wiring": "verifyWiring",
      start: "start",
      "check-bot": "checkBot",
      arm: "arm",
    } as const
    const name = names[stage]
    const original = host.ports[name] as (signal: AbortSignal) => Promise<never>
    const ports = {
      ...host.ports,
      [name]: async (signal: AbortSignal) => {
        const result = await original(signal)
        abort.abort(new Error("cancelled"))
        return result
      },
    }
    const outcome = await runSwitch(ports, abort.signal)
    expect(outcome).toMatchObject({ kind: "held", stage, reason: "cancelled" })
    if (stage !== "check-route" && stage !== "disarm") expect(host.vm().status).toBe("Stopped")
    expect(host.starts).not.toContain("dsh-bots")
  })
})
