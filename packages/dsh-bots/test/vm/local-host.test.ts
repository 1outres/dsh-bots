import { describe, expect, it } from "vitest"
import {
  createLocalHostFinder,
  httpsTargetOf,
  type LocalIncus,
  LocalIncusMissingError,
  type OwnedInstance,
} from "../../src/vm/host/local-host"
import type { PlacementReading } from "../../src/vm/host/placement/store"

const OWNER = "a".repeat(16)
const DSH: Readonly<Record<string, string>> = {
  "user.dsh-bots.pool": "dsh",
  "user.dsh-bots.network": "dshbr0",
}
const DEFAULT_PROJECTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "dsh-bots": DSH,
}

interface World {
  trusted?: boolean
  missing?: boolean
  address?: string
  owned?: readonly OwnedInstance[]
  projects?: Readonly<Record<string, Readonly<Record<string, string>>>>
  reading?: PlacementReading
  known?: readonly string[]
}

function finderOf(world: World) {
  const calls: string[] = []
  const incus: LocalIncus = {
    async server() {
      if (world.missing === true) throw new LocalIncusMissingError("/var/lib/incus/unix.socket")
      return {
        trusted: world.trusted ?? true,
        fingerprint: "f".repeat(64),
        httpsAddress: world.address,
      }
    },
    ownedInstances: async () => world.owned ?? [],
    projectConfig: async (project) => (world.projects ?? DEFAULT_PROJECTS)[project],
    async listenHttps(address) {
      calls.push(`listen ${address}`)
    },
    async issueToken(name, project, addresses) {
      calls.push(`token ${name} ${project} ${addresses.join(",")}`)
      return "TOKEN"
    },
  }
  const finder = createLocalHostFinder({
    incusAt: (socket) => {
      calls.push(`socket ${socket}`)
      return incus
    },
    reading: async () => world.reading ?? { kind: "none" },
    knownBots: async () => world.known ?? ["b1", "b2"],
    owner: OWNER,
    configuredProject: "dsh-bots",
    clientName: "dsh-bots@pc",
  })
  return { finder, calls }
}

const both = [
  { project: "dsh-bots", botId: "b1" },
  { project: "dsh-bots", botId: "b2" },
]

describe("finding this machine's Incus with earlier bot VMs", () => {
  it("chooses it when the one project with this installation's VMs is the expected dsh-bots project", async () => {
    const { finder } = finderOf({ owned: [...both, { project: "dsh-bots", botId: "deleted" }] })
    expect(await finder.find()).toEqual({
      kind: "adopt",
      socket: "/var/lib/incus/unix.socket",
      project: "dsh-bots",
      bots: 2,
    })
  })

  it("uses the socket and project a 0.5.x VM host stored", async () => {
    const { finder, calls } = finderOf({
      reading: { kind: "migration-required", from: { socket: "/run/incus.sock", project: "bots" } },
      owned: [{ project: "bots", botId: "b1" }],
      projects: { bots: DSH },
    })
    expect(await finder.find()).toMatchObject({
      kind: "adopt",
      socket: "/run/incus.sock",
      project: "bots",
    })
    expect(calls).toEqual(["socket /run/incus.sock"])
  })

  it("does nothing when a VM host is chosen, no bot had a VM, or there is no Incus here", async () => {
    const placed = {
      kind: "placed",
      placement: { version: 3, backend: {}, origin: { kind: "custom" } },
    } as unknown as PlacementReading
    expect(await finderOf({ reading: placed, owned: both }).finder.find()).toEqual({
      kind: "nothing",
    })
    expect(await finderOf({ known: [], owned: both }).finder.find()).toEqual({ kind: "nothing" })
    expect(await finderOf({ missing: true }).finder.find()).toEqual({ kind: "nothing" })
  })

  it("only offers it when the VMs are in several projects", async () => {
    const result = await finderOf({
      owned: [both[0] as OwnedInstance, { project: "lab", botId: "b2" }],
      projects: { "dsh-bots": DSH, lab: DSH },
    }).finder.find()
    expect(result).toEqual({
      kind: "offer",
      found: {
        socket: "/var/lib/incus/unix.socket",
        expected: "dsh-bots",
        projects: [
          { project: "dsh-bots", bots: 1 },
          { project: "lab", bots: 1 },
        ],
        hold: "several-projects",
      },
    })
  })

  it("only offers it when the VMs are in another project than the settings name", async () => {
    const result = await finderOf({
      owned: [{ project: "lab", botId: "b1" }],
      projects: { lab: DSH },
    }).finder.find()
    expect(result).toMatchObject({ kind: "offer", found: { hold: "project-differs" } })
  })

  it("offers no button for a project that was not made for dsh-bots", async () => {
    const result = await finderOf({ owned: both, projects: { "dsh-bots": {} } }).finder.find()
    expect(result).toMatchObject({
      kind: "offer",
      found: { hold: "not-for-dsh-bots", projects: [] },
    })
  })

  it("offers the expected project when the bots' VMs are all gone, and says when the socket is closed", async () => {
    expect(await finderOf({ owned: [] }).finder.find()).toMatchObject({
      kind: "offer",
      found: { hold: "no-bot-vms", projects: [{ project: "dsh-bots", bots: 0 }] },
    })
    expect(await finderOf({ owned: [], projects: {} }).finder.find()).toEqual({ kind: "nothing" })
    expect(await finderOf({ trusted: false }).finder.find()).toMatchObject({
      kind: "offer",
      found: {
        hold: "failed",
        reason: "this user cannot use the Incus socket /var/lib/incus/unix.socket",
      },
    })
  })

  it("turns on the HTTPS API on loopback only when it is off, then issues a token for the project", async () => {
    const off = finderOf({})
    expect(await off.finder.prepare("/s", "dsh-bots")).toEqual({
      token: "TOKEN",
      url: "https://127.0.0.1:8443",
      project: "dsh-bots",
    })
    expect(off.calls).toEqual([
      "socket /s",
      "listen 127.0.0.1:8443",
      "token dsh-bots@pc dsh-bots 127.0.0.1:8443",
    ])
    const on = finderOf({ address: ":9443" })
    expect((await on.finder.prepare("/s", "dsh-bots")).url).toBe("https://127.0.0.1:9443")
    expect(on.calls).toEqual(["socket /s", "token dsh-bots@pc dsh-bots 127.0.0.1:9443"])
    await expect(finderOf({}).finder.prepare("/s", "other")).rejects.toThrow(
      "was not made for dsh-bots",
    )
  })

  it("reaches Incus on loopback for a wildcard address and on the named address otherwise", () => {
    expect(httpsTargetOf("[::]:8443")).toEqual({
      url: "https://127.0.0.1:8443",
      address: "127.0.0.1:8443",
    })
    expect(httpsTargetOf("0.0.0.0:8443").url).toBe("https://127.0.0.1:8443")
    expect(httpsTargetOf("10.0.0.5:8444")).toEqual({
      url: "https://10.0.0.5:8444",
      address: "10.0.0.5:8444",
    })
    expect(() => httpsTargetOf("10.0.0.5:x")).toThrow("names no port")
  })
})
