import { describe, expect, it } from "vitest"
import { checkInventory } from "../../src/connector-phone/host/inventory"
import { parsePoolCommand } from "../../src/connector-phone/shared/pool"
import { P1, P2 } from "./support"

describe("the phones in the settings", () => {
  it("have their own id, serial, SSID and VLAN", () => {
    expect(checkInventory([P1, P2])).toEqual([P1, P2])
    for (const key of ["id", "serial", "ssid", "vlan", "mac"] as const) {
      expect(() => checkInventory([P1, { ...P2, [key]: P1[key] }])).toThrow(`same ${key}`)
    }
  })

  it("may leave the MAC out, also more than one", () => {
    const without = [P1, P2].map((phone) => ({ ...phone, mac: "" }))
    expect(checkInventory(without)).toEqual(without)
  })

  it("are refused when a value cannot be right", () => {
    for (const wrong of [
      { id: "A b" },
      { serial: "-s x; y" },
      { model: " " },
      { ssid: "" },
      { ssid: "あ".repeat(11) },
      { vlan: 0 },
      { vlan: 4095 },
      { mac: "3C:B0:ED:00:00:41" },
      { mac: "01:00:5e:00:00:01" },
      { mac: "3c-b0-ed-00-00-41" },
    ]) {
      expect(() => checkInventory([{ ...P1, ...wrong }])).toThrow(/in the settings/)
    }
  })
})

describe("a command from the panel", () => {
  it("names a known command and its phone or bot", () => {
    expect(parsePoolCommand({ type: "assign", phoneId: "p1", more: 1 })).toEqual({
      type: "assign",
      phoneId: "p1",
    })
    expect(parsePoolCommand({ type: "decline", botId: "b1" })).toEqual({
      type: "decline",
      botId: "b1",
    })
    for (const item of [
      null,
      {},
      { type: "decline" },
      { type: "wipe", phoneId: "p1" },
      { type: "ready" },
    ]) {
      expect(() => parsePoolCommand(item)).toThrow("unknown phone pool command")
    }
  })
})
