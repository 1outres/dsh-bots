import type { LocalHostFound, LocalHostHold, LocalHostProject } from "@loutres/dsh-bot-core"
import { NETWORK_KEY, POOL_KEY } from "./backend/incus/check"
import type { PlacementReading } from "./placement/store"

export const LOCAL_INCUS_SOCKET = "/var/lib/incus/unix.socket"
export const LOCAL_HTTPS_ADDRESS = "127.0.0.1:8443"

export interface LocalIncusServer {
  readonly trusted: boolean
  readonly fingerprint: string
  readonly httpsAddress: string | undefined
}

export interface OwnedInstance {
  readonly project: string
  readonly botId: string
}

export interface LocalIncus {
  server(): Promise<LocalIncusServer>
  ownedInstances(owner: string): Promise<readonly OwnedInstance[]>
  projectConfig(project: string): Promise<Readonly<Record<string, string>> | undefined>
  listenHttps(address: string): Promise<void>
  issueToken(clientName: string, project: string, addresses: readonly string[]): Promise<string>
}

export class LocalIncusMissingError extends Error {
  constructor(readonly socket: string) {
    super(`there is no Incus socket at ${socket}`)
    this.name = "LocalIncusMissingError"
  }
}

export interface LocalHostDeps {
  readonly incusAt: (socket: string) => LocalIncus
  readonly reading: () => Promise<PlacementReading>
  readonly knownBots: () => Promise<readonly string[]>
  readonly owner: string
  readonly configuredProject: string
  readonly clientName: string
}

export interface LocalAdoption {
  readonly token: string
  readonly url: string
  readonly project: string
}

export type LocalFinding =
  | { readonly kind: "nothing" }
  | {
      readonly kind: "adopt"
      readonly socket: string
      readonly project: string
      readonly bots: number
    }
  | { readonly kind: "offer"; readonly found: LocalHostFound }

export interface LocalHostFinder {
  find(): Promise<LocalFinding>
  prepare(socket: string, project: string): Promise<LocalAdoption>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const LOOPBACK_HOSTS = new Set([
  "",
  "0.0.0.0",
  "::",
  "[::]",
  "127.0.0.1",
  "localhost",
  "[::1]",
  "::1",
])

export function httpsTargetOf(address: string): { readonly url: string; readonly address: string } {
  const at = address.lastIndexOf(":")
  const host = at < 0 ? address : address.slice(0, at)
  const port = at < 0 ? "8443" : address.slice(at + 1)
  if (!/^\d+$/.test(port)) throw new Error(`Incus listens on "${address}", which names no port`)
  const reach = LOOPBACK_HOSTS.has(host) ? "127.0.0.1" : host
  return { url: `https://${reach}:${port}`, address: `${reach}:${port}` }
}

const madeForDshBots = (config: Readonly<Record<string, string>> | undefined) =>
  config !== undefined && (config[POOL_KEY] ?? "") !== "" && (config[NETWORK_KEY] ?? "") !== ""

export function createLocalHostFinder(deps: LocalHostDeps): LocalHostFinder {
  async function usable(
    incus: LocalIncus,
    projects: readonly LocalHostProject[],
  ): Promise<readonly LocalHostProject[]> {
    const checked = await Promise.all(
      projects.map(async (entry) =>
        madeForDshBots(await incus.projectConfig(entry.project)) ? [entry] : [],
      ),
    )
    return checked.flat()
  }

  async function find(): Promise<LocalFinding> {
    const reading = await deps.reading()
    if (reading.kind === "placed") return { kind: "nothing" }
    const known = new Set(await deps.knownBots())
    if (known.size === 0) return { kind: "nothing" }
    const socket = reading.kind === "migration-required" ? reading.from.socket : LOCAL_INCUS_SOCKET
    const expected =
      reading.kind === "migration-required" ? reading.from.project : deps.configuredProject
    const incus = deps.incusAt(socket)
    const offer = (
      hold: LocalHostHold,
      projects: readonly LocalHostProject[],
      reason?: string,
    ): LocalFinding => ({
      kind: "offer",
      found: { socket, expected, projects, hold, ...(reason === undefined ? {} : { reason }) },
    })
    let owned: readonly OwnedInstance[]
    try {
      const server = await incus.server()
      if (!server.trusted) {
        return offer("failed", [], `this user cannot use the Incus socket ${socket}`)
      }
      owned = await incus.ownedInstances(deps.owner)
    } catch (error) {
      if (error instanceof LocalIncusMissingError) return { kind: "nothing" }
      return offer("failed", [], messageOf(error))
    }
    const counts = new Map<string, number>()
    for (const instance of owned) {
      if (!known.has(instance.botId)) continue
      counts.set(instance.project, (counts.get(instance.project) ?? 0) + 1)
    }
    const found = [...counts].map(([project, bots]) => ({ project, bots }))
    if (found.length === 0) {
      const projects = await usable(incus, [{ project: expected, bots: 0 }])
      return projects.length === 0 ? { kind: "nothing" } : offer("no-bot-vms", projects)
    }
    const projects = await usable(incus, found)
    if (found.length > 1) return offer("several-projects", projects)
    const [only] = found as [LocalHostProject]
    if (projects.length === 0) return offer("not-for-dsh-bots", [])
    if (only.project !== expected) return offer("project-differs", projects)
    return { kind: "adopt", socket, project: only.project, bots: only.bots }
  }

  async function prepare(socket: string, project: string): Promise<LocalAdoption> {
    const incus = deps.incusAt(socket)
    const server = await incus.server()
    if (!server.trusted) throw new Error(`this user cannot use the Incus socket ${socket}`)
    if (!madeForDshBots(await incus.projectConfig(project))) {
      throw new Error(`the Incus project ${project} was not made for dsh-bots`)
    }
    let address = server.httpsAddress
    if (address === undefined) {
      await incus.listenHttps(LOCAL_HTTPS_ADDRESS)
      address = LOCAL_HTTPS_ADDRESS
    }
    const target = httpsTargetOf(address)
    const token = await incus.issueToken(deps.clientName, project, [target.address])
    return { token, url: target.url, project }
  }

  return { find, prepare }
}
