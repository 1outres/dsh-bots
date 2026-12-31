import { describe, expect, it } from "vitest"
import type { ImageBackend } from "../../../src/vm/host/backend/contract"
import { createExitImage } from "../../../src/vm/host/image/exit-image"
import { exitKeyRecord } from "../../../src/vm/host/placement/secrets"
import { type Config, Config as ConfigOf, exitImageOf } from "../../../src/vm/index"
import { PUBLIC_KEY, RELAY_KEY } from "./support"

const imageWith = (target: string | undefined, managed: boolean) => {
  const asked: string[] = []
  const image = createExitImage({
    images: async () => ({ target: async () => target }) as unknown as ImageBackend,
    alias: "dsh-bot-exit",
    managed,
    misconfigured: false,
    gate: {
      async ready() {
        asked.push("ready")
      },
    },
  })
  return { image, asked }
}

describe("the image of the gateways on a VM host", () => {
  it("is there, can be downloaded, or must be built", async () => {
    expect(await imageWith("f", true).image.state()).toBe("ready")
    expect(await imageWith(undefined, true).image.state()).toBe("downloadable")
    expect(await imageWith(undefined, false).image.state()).toBe("missing")
  })

  it("is a problem of the exits only when its mirror is set wrong", async () => {
    const config = (change: Partial<Config>) => ({ ...ConfigOf({} as never), ...change })
    const imageOf = (change: Partial<Config>, target?: string) =>
      exitImageOf(
        config(change),
        "/nowhere",
        async () => ({ target: async () => target }) as unknown as ImageBackend,
        () => "here",
        () => {},
      ).image
    const half = imageOf({ exitImageBaseUrl: "https://mirror" }, "old")
    expect(await half.state()).toBe("misconfigured")
    await expect(half.ready()).rejects.toThrow(/must be set together/)
    const off = imageOf({ exitImageBaseUrl: "https://mirror", manageExitImage: false }, "own")
    expect(await off.state()).toBe("ready")
    await off.ready()
    expect(await imageOf({}).state()).toBe("missing")
  })

  it("is asked for through the same gate as the base image", async () => {
    const { image, asked } = imageWith(undefined, true)
    await image.ready()
    expect(asked).toEqual(["ready"])
  })
})

it("keeps each key of an exit in a record of its own", () => {
  const first = exitKeyRecord("bot-vm", "vpn-1", PUBLIC_KEY)
  const second = exitKeyRecord("bot-vm", "vpn-1", RELAY_KEY)
  expect(first.key).toMatch(/^bot-vm\/exit-vpn-1-[A-Za-z0-9]{16}$/)
  expect(second.key).not.toBe(first.key)
})
