import { describe, expect, it, vi } from "vitest"
import { createSpaceRelays } from "../src/host/spaces/relays"
import { spaceIdOf } from "../src/shared/spaces"
import { call, type SpacesHarness, spacesHarness } from "./support/spaces"

const ID = spaceIdOf("b1", "demo")

describe("the relay registry", () => {
  it("counts a Space's relays, closes the matched ones and forgets them", () => {
    const relays = createSpaceRelays()
    const closed = vi.fn()
    const first = relays.open({
      spaceId: ID,
      access: "a",
      viewer: "owner",
      expiresAt: null,
      close: closed,
    })
    const second = relays.open({
      spaceId: ID,
      access: "b",
      viewer: "public",
      expiresAt: null,
      close: closed,
    })
    relays.open({
      spaceId: "other:x",
      access: "c",
      viewer: "owner",
      expiresAt: null,
      close: closed,
    })
    expect(relays.count(ID)).toBe(2)
    relays.close((relay) => relay.spaceId === ID && relay.viewer === "public")
    expect(closed).toHaveBeenCalledOnce()
    expect(relays.count(ID)).toBe(1)
    first()
    expect(relays.count(ID)).toBe(0)
    second()
    relays.dispose()
    expect(closed).toHaveBeenCalledTimes(2)
  })
})

describe("open relays of a Space", () => {
  async function ready(): Promise<SpacesHarness> {
    const h = await spacesHarness()
    await call(h, "space_create", { space: "demo", title: "Demo" })
    return h
  }

  it("closes when its link is revoked", async () => {
    const h = await ready()
    const link = await h.spaces.manager.link(ID, {
      label: "phone",
      days: 1,
      reason: null,
      issuedBy: "owner",
    })
    const close = vi.fn()
    h.spaces.relays.open({ spaceId: ID, access: link.hash, viewer: "link", expiresAt: null, close })
    await h.spaces.manager.revokeLink(ID, link.hash.slice(0, 12))
    expect(close).toHaveBeenCalledOnce()
    expect(h.spaces.relays.count(ID)).toBe(0)
  })

  it("closes public relays when the Space becomes owner only again", async () => {
    const h = await ready()
    await h.spaces.manager.setVisibility(ID, "public", "owner")
    const close = vi.fn()
    h.spaces.relays.open({
      spaceId: ID,
      access: "public-hash",
      viewer: "public",
      expiresAt: null,
      close,
    })
    await h.spaces.manager.setVisibility(ID, "owner", "owner")
    expect(close).toHaveBeenCalledOnce()
    expect(h.spaces.relays.count(ID)).toBe(0)
  })

  it("closes every relay of a deleted Space", async () => {
    const h = await ready()
    const close = vi.fn()
    for (const viewer of ["owner", "link"] as const) {
      h.spaces.relays.open({ spaceId: ID, access: viewer, viewer, expiresAt: null, close })
    }
    expect(h.spaces.relays.count(ID)).toBe(2)
    expect(await h.spaces.manager.discard(ID)).toBe(true)
    expect(close).toHaveBeenCalledTimes(2)
    expect(h.spaces.relays.count(ID)).toBe(0)
  })

  it("closes every relay when the Space switches source", async () => {
    const h = await ready()
    const close = vi.fn()
    h.spaces.relays.open({ spaceId: ID, access: "owner", viewer: "owner", expiresAt: null, close })
    await h.spaces.manager.setSource(ID, { kind: "environment-http", port: 3000 })
    expect(close).toHaveBeenCalledOnce()
  })
})
