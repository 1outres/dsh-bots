import { describe, expect, it } from "vitest"
import { createKeyedSerial } from "../src/host/serial"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("keyed serial lines", () => {
  it("run the work of one key one at a time, and go on after a failure", async () => {
    const serial = createKeyedSerial<string>()
    const log: string[] = []
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const first = serial.run("a", async () => {
      log.push("a1 starts")
      await held
      throw new Error("a1 failed")
    })
    const second = serial.run("a", async () => {
      log.push("a2")
      return "a2"
    })
    const other = serial.run("b", async () => {
      log.push("b1")
      return "b1"
    })
    await other
    expect(log).toEqual(["a1 starts", "b1"])
    release()
    await expect(first).rejects.toThrow("a1 failed")
    await expect(second).resolves.toBe("a2")
    expect(log).toEqual(["a1 starts", "b1", "a2"])
  })

  it("tell whether a key has work, and forget it before the caller sees the outcome", async () => {
    const serial = createKeyedSerial<object>()
    const key = {}
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const work = serial.run(key, () => held)
    expect(serial.pending(key)).toBeDefined()
    const seen: (Promise<void> | undefined)[] = []
    const done = work.finally(() => seen.push(serial.pending(key)))
    release()
    await done
    expect(seen).toEqual([undefined])
    await settle()
    expect(serial.pending(key)).toBeUndefined()
  })
})
