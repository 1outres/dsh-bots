import {
  type EnvironmentHostProblem,
  EnvironmentHostProblemError,
  type PlacementProblemCode,
  type ProblemFix,
  type VmBackendKind,
} from "@loutres/dsh-bot-core"
import type { VmBackend } from "../backend/contract"
import type { StoredPlacement } from "./placement"
import type { SecretStore } from "./secrets"
import type { PlacementReading, PlacementStore } from "./store"

export class PlacementError extends EnvironmentHostProblemError {
  override readonly name = "PlacementError"
}

const CHOOSE_HOST: ProblemFix = { kind: "choose-host" }

export function placementProblem(
  code: PlacementProblemCode,
  message: string,
  fix: ProblemFix = CHOOSE_HOST,
): EnvironmentHostProblem {
  return { scope: "placement", code, message, fix }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function problemOf(error: unknown): EnvironmentHostProblem {
  if (error instanceof PlacementError) return error.problem
  return placementProblem(
    "stored-unreadable",
    `the chosen VM host cannot be used: ${messageOf(error)}`,
  )
}

export interface BackendConnection {
  readonly backend: VmBackend
  close(): void
}

export interface PlacementScopeDeps {
  readonly store: PlacementStore
  secretOf(kind: VmBackendKind): SecretStore
  connect(placement: StoredPlacement, secret: string): BackendConnection
  placeOf(placement: StoredPlacement): string
  leaving(placement: StoredPlacement): Promise<void>
  arrived(): void
}

export interface ActivePlacement {
  readonly placement: StoredPlacement
  readonly backend: VmBackend
}

export interface PlacementScope {
  reading(): Promise<PlacementReading>
  current(): Promise<ActivePlacement>
  backend(): Promise<VmBackend>
  place(): string | undefined
  secretUsable(kind: VmBackendKind): Promise<void>
  choose(placement: StoredPlacement, secret: string): Promise<void>
  rewrite(placement: StoredPlacement): Promise<void>
  clear(): Promise<void>
  close(): void
}

interface Connected {
  readonly active: ActivePlacement
  readonly connection: BackendConnection
}

export function createPlacementScope(deps: PlacementScopeDeps): PlacementScope {
  let resolved: Promise<Connected> | undefined
  let latest: string | undefined

  async function placed(): Promise<StoredPlacement> {
    const reading = await deps.store.read()
    switch (reading.kind) {
      case "none":
        throw new PlacementError(placementProblem("placement-none", "no VM host is chosen"))
      case "migration-required":
        throw new PlacementError(
          placementProblem(
            "migration-required",
            `this machine's Incus socket (${reading.from.socket}, project ${reading.from.project}) is no longer used; the VM host must move to HTTPS`,
            { kind: "text", text: "move this machine's VM host in the dsh-bots settings" },
          ),
        )
      case "placed":
        return reading.placement
    }
  }

  async function resolve(): Promise<Connected> {
    const placement = await placed()
    const secret = await deps.secretOf(placement.backend.kind).read()
    if (secret === undefined) {
      throw new PlacementError(
        placementProblem(
          "secret-missing",
          `the key for the VM host ${placement.backend.url} is missing from DSH's secret store`,
        ),
      )
    }
    const connection = deps.connect(placement, secret)
    latest = deps.placeOf(placement)
    return { connection, active: { placement, backend: connection.backend } }
  }

  function drop(): void {
    const earlier = resolved
    resolved = undefined
    void earlier?.then(
      ({ connection }) => connection.close(),
      () => {},
    )
  }

  async function moving(change: () => Promise<void>): Promise<void> {
    const reading = await deps.store.read().catch(() => undefined)
    try {
      if (reading?.kind === "placed") await deps.leaving(reading.placement)
      await change()
    } finally {
      deps.arrived()
    }
  }

  async function previousKind(): Promise<VmBackendKind | undefined> {
    const reading = await deps.store.read()
    return reading.kind === "placed" ? reading.placement.backend.kind : undefined
  }

  async function current(): Promise<ActivePlacement> {
    resolved ??= resolve()
    const attempt = resolved
    try {
      return (await attempt).active
    } catch (error) {
      if (resolved === attempt) {
        resolved = undefined
        latest = undefined
      }
      throw error
    }
  }

  return {
    reading: () => deps.store.read(),
    current,
    backend: async () => (await current()).backend,
    place: () => latest,
    async secretUsable(kind) {
      await deps.secretOf(kind).read()
    },
    choose: (placement, secret) =>
      moving(async () => {
        const before = await previousKind().catch(() => undefined)
        await deps.secretOf(placement.backend.kind).write(secret)
        if (before !== undefined && before !== placement.backend.kind) {
          await deps.secretOf(before).clear()
        }
        await deps.store.write(placement)
        drop()
        latest = deps.placeOf(placement)
      }),
    async rewrite(placement) {
      await deps.store.write(placement)
      drop()
    },
    clear: () =>
      moving(async () => {
        const before = await previousKind().catch(() => undefined)
        if (before !== undefined) await deps.secretOf(before).clear()
        await deps.store.clear()
        drop()
        latest = undefined
      }),
    close: drop,
  }
}
