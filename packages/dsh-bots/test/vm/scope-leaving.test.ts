import { describe, expect, it } from "vitest"
import type { VmBackend } from "../../src/vm/host/backend/contract"
import type { StoredPlacement } from "../../src/vm/host/placement/placement"
import { createPlacementScope } from "../../src/vm/host/placement/scope"

const placementOf = (url: string): StoredPlacement => ({
  version: 3,
  origin: { kind: "custom" },
  backend: {
    kind: "incus",
    url,
    project: "dsh-bots",
    serverCertificate: "",
    serverCertificateSha256: url,
    clientCertificate: "",
  } as Extract<StoredPlacement["backend"], { readonly kind: "incus" }>,
})

function setup(placed: StoredPlacement | undefined, fails: "leaving" | "write" | undefined) {
  let stored = placed
  const calls: string[] = []
  const scope = createPlacementScope({
    store: {
      read: async () =>
        stored === undefined ? { kind: "none" } : { kind: "placed", placement: stored },
      async write(placement) {
        if (fails === "write") throw new Error("the disk is full")
        calls.push(`write ${placement.backend.url}`)
        stored = placement
      },
      async clear() {
        calls.push("clear")
        stored = undefined
      },
    },
    secretOf: () => ({ read: async () => "key", write: async () => {}, clear: async () => {} }),
    connect: () => ({ backend: {} as VmBackend, close: () => {} }),
    placeOf: ({ backend }) => backend.url,
    async leaving(placement) {
      calls.push(`leaving ${placement.backend.url}`)
      if (fails === "leaving") throw new Error("no record could be written")
    },
    arrived: () => calls.push("arrived"),
  })
  return { scope, calls }
}

describe("changing the VM host", () => {
  it("leaves the old one before the new one is stored", async () => {
    const { scope, calls } = setup(placementOf("old"), undefined)
    await scope.choose(placementOf("new"), "key")
    await scope.clear()
    expect(calls).toEqual([
      "leaving old",
      "write new",
      "arrived",
      "leaving new",
      "clear",
      "arrived",
    ])
  })

  it("leaves nothing the first time", async () => {
    const { scope, calls } = setup(undefined, undefined)
    await scope.choose(placementOf("new"), "key")
    expect(calls).toEqual(["write new", "arrived"])
  })

  it.each(["leaving", "write"] as const)("goes on with the old one when %s fails", async (what) => {
    const { scope, calls } = setup(placementOf("old"), what)
    await expect(scope.choose(placementOf("new"), "key")).rejects.toThrow()
    expect(calls).toEqual(["leaving old", "arrived"])
  })
})
