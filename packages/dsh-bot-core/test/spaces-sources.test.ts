import { describe, expect, it, vi } from "vitest"
import { createSpaceSources } from "../src/host/spaces/sources"
import type {
  SpaceContentRequest,
  SpaceContentResult,
  SpaceSource,
  SpaceUpgradeRequest,
} from "../src/spaces-contract"
import { spaceRecord } from "./support/spaces"

const request = (kind: "snapshot" | "environment-http"): SpaceContentRequest => ({
  space: spaceRecord(kind === "snapshot" ? { kind, revision: 1 } : { kind, port: 3000 }),
  path: "index.html",
  query: "",
  method: "GET",
  headers: [],
  body: null,
  viewer: "owner",
  prefix: "/bot-spaces/s/TOKEN/",
  signal: new AbortController().signal,
})

const upgradeRequest = (): SpaceUpgradeRequest => ({
  space: spaceRecord({ kind: "environment-http", port: 3000 }),
  path: "ws",
  query: "",
  headers: [],
  viewer: "owner",
  prefix: "/bot-spaces/s/TOKEN/",
  signal: new AbortController().signal,
})

const fake = (
  kind: string,
  result: SpaceContentResult,
  upgrade?: SpaceSource["upgrade"],
): SpaceSource => ({
  kind,
  serve: async () => result,
  ...(upgrade === undefined ? {} : { upgrade }),
  subscribe: () => () => {},
})

describe("Space sources", () => {
  it("picks the source of the Space's kind and stops when it unregisters", async () => {
    const sources = createSpaceSources()
    const response: SpaceContentResult = {
      kind: "response",
      status: 200,
      headers: [["content-type", "text/plain"]],
      body: null,
    }
    const snapshot = fake("snapshot", response)
    const off = sources.register(snapshot)
    expect(await sources.serve(request("snapshot"))).toBe(response)
    expect(await sources.serve(request("environment-http"))).toEqual({
      kind: "unavailable",
      reason: 'no space source of kind "environment-http" is registered',
    })
    off()
    expect(await sources.serve(request("snapshot"))).toEqual({
      kind: "unavailable",
      reason: 'no space source of kind "snapshot" is registered',
    })
  })

  it("refuses a second source of the same kind", () => {
    const sources = createSpaceSources()
    const response: SpaceContentResult = { kind: "not-found" }
    sources.register(fake("snapshot", response))
    expect(() => sources.register(fake("snapshot", response))).toThrow(
      'a space source of kind "snapshot" is already registered',
    )
  })

  it("passes upgrades only to a source that has them", async () => {
    const sources = createSpaceSources()
    const response: SpaceContentResult = { kind: "not-found" }
    const off = sources.register(fake("environment-http", response))
    const client = { destroyed: false } as never
    const request = upgradeRequest()
    expect(await sources.upgrade(request, client, new Uint8Array())).toEqual({
      kind: "not-supported",
    })
    off()
    expect(await sources.upgrade(request, client, new Uint8Array())).toEqual({
      kind: "unavailable",
      reason: 'no space source of kind "environment-http" is registered',
    })
    const upgrade = vi.fn(async () => ({ kind: "upgraded" as const }))
    sources.register(fake("environment-http", response, upgrade))
    const head = new Uint8Array([1, 2])
    expect(await sources.upgrade(request, client, head)).toEqual({ kind: "upgraded" })
    expect(upgrade).toHaveBeenCalledWith(request, client, head)
  })

  it("releases the open relays of every registered source", () => {
    const sources = createSpaceSources()
    const release = vi.fn()
    sources.register({ ...fake("snapshot", { kind: "not-found" }), release })
    sources.release("b1:demo")
    expect(release).toHaveBeenCalledWith("b1:demo")
  })

  it("treats subscribe as optional", () => {
    const sources = createSpaceSources()
    sources.register({ kind: "environment-http", serve: async () => ({ kind: "not-found" }) })
    const off = sources.subscribe(spaceRecord({ kind: "environment-http", port: 1 }), () => {})
    expect(off).toBeTypeOf("function")
    expect(off).not.toThrow()
  })

  it("returns the typed outcome of a source's upgrade", async () => {
    const sources = createSpaceSources()
    sources.register({
      kind: "environment-http",
      serve: async () => ({ kind: "not-found" }),
      upgrade: async () => ({ kind: "unavailable", reason: "nothing is listening on port 3000" }),
    })
    const client = { destroyed: false } as never
    expect(await sources.upgrade(upgradeRequest(), client, new Uint8Array())).toEqual({
      kind: "unavailable",
      reason: "nothing is listening on port 3000",
    })
    sources.register({
      kind: "snapshot",
      serve: async () => ({ kind: "not-found" }),
      upgrade: async () => ({ kind: "rejected", message: "the server answered 404" }),
    })
    expect(
      await sources.upgrade(
        { ...upgradeRequest(), space: spaceRecord({ kind: "snapshot", revision: 1 }) },
        client,
        new Uint8Array(),
      ),
    ).toEqual({ kind: "rejected", message: "the server answered 404" })
  })

  it("unsubscribes through the source of the Space's kind", () => {
    const sources = createSpaceSources()
    const off = vi.fn()
    const subscribe = vi.fn(() => off)
    sources.register({ ...fake("snapshot", { kind: "not-found" }), subscribe })
    const unsubscribe = sources.subscribe(spaceRecord({ kind: "snapshot", revision: 1 }), () => {})
    unsubscribe()
    expect(subscribe).toHaveBeenCalledOnce()
    expect(off).toHaveBeenCalledOnce()
    expect(
      sources.subscribe(spaceRecord({ kind: "environment-http", port: 1 }), () => {}),
    ).toBeTypeOf("function")
  })
})
