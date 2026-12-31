import { spawnSync } from "node:child_process"
import { describe, expect, it } from "vitest"
import { botCheckOf, botCheckScript } from "../../../src/vm/host/exit/bot-check"

const EXIT = 'exit {"ip":"198.51.100.7","mullvad_exit_ip":true}'

describe("the check inside a bot's VM", () => {
  it("is valid bash", () => {
    const run = spawnSync("bash", ["-n"], { input: botCheckScript(), encoding: "utf8" })
    expect(run.status, run.stderr).toBe(0)
  })

  it("is read", () => {
    expect(botCheckOf(`gateway 10.241.1.1\n${EXIT}\nipv6 closed\nend\n`)).toEqual({
      exit: { kind: "answered", ip: "198.51.100.7", mullvad: true },
      ipv6: "closed",
      reached: [],
    })
  })

  it("names what it reached", () => {
    const seen = botCheckOf(`gateway \nopen 10.0.0.1:22\n${EXIT}\nipv6 open\nend\n`)
    expect(seen).toMatchObject({ ipv6: "open", reached: ["10.0.0.1:22"] })
  })

  it("says when the exit did not answer", () => {
    expect(botCheckOf("gateway \nexit-failed 28\nipv6 closed\nend\n").exit).toEqual({
      kind: "unreachable",
      reason: "curl failed (exit 28)",
    })
  })

  it.each([
    ["nothing", ""],
    ["a run cut short", `gateway \n${EXIT}\nipv6 closed\n`],
    ["no exit line", "gateway \nipv6 closed\nend\n"],
    ["no IPv6 line", `gateway \n${EXIT}\nend\n`],
    ["no gateway line", `${EXIT}\nipv6 closed\nend\n`],
    ["an answer that is not JSON", "gateway \nexit <html>\nipv6 closed\nend\n"],
  ])("is refused with %s", (_what, text) => {
    expect(() => botCheckOf(text)).toThrow(/check inside the bot's VM/)
  })
})
