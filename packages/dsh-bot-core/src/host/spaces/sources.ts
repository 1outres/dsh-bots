import type { Duplex } from "node:stream"
import { type SpaceRecord, spaceIdOf } from "../../shared/spaces"
import type {
  SpaceContentRequest,
  SpaceContentResult,
  SpaceSource,
  SpaceUpgradeRequest,
  SpaceUpgradeResult,
} from "../../spaces-contract"
import type { SpaceBlobs } from "./blobs"
import { headerValue } from "./headers"
import type { SpaceStore } from "./store"

export type SpaceUpgradeOutcome = SpaceUpgradeResult | { readonly kind: "not-supported" }

export interface SpaceSources {
  register(source: SpaceSource): () => void
  serve(request: SpaceContentRequest): Promise<SpaceContentResult>
  upgrade(
    request: SpaceUpgradeRequest,
    client: Duplex,
    head: Uint8Array,
  ): Promise<SpaceUpgradeOutcome>
  subscribe(space: SpaceRecord, listener: () => void): () => void
  release(spaceId: string): void
  dispose(): Promise<void>
}

export function createSpaceSources(): SpaceSources {
  const sources = new Map<string, SpaceSource>()
  return {
    register(source) {
      if (sources.has(source.kind)) {
        throw new Error(`a space source of kind "${source.kind}" is already registered`)
      }
      sources.set(source.kind, source)
      return () => {
        if (sources.get(source.kind) === source) sources.delete(source.kind)
      }
    },
    serve(request) {
      const source = sources.get(request.space.source.kind)
      if (source === undefined) {
        return Promise.resolve({
          kind: "unavailable",
          reason: `no space source of kind "${request.space.source.kind}" is registered`,
        })
      }
      return source.serve(request)
    },
    async upgrade(request, client, head) {
      const source = sources.get(request.space.source.kind)
      if (source === undefined) {
        return {
          kind: "unavailable",
          reason: `no space source of kind "${request.space.source.kind}" is registered`,
        }
      }
      if (source.upgrade === undefined) return { kind: "not-supported" }
      return source.upgrade(request, client, head)
    },
    subscribe(space, listener) {
      const source = sources.get(space.source.kind)
      return source?.subscribe?.(space, listener) ?? (() => {})
    },
    release(spaceId) {
      for (const source of sources.values()) source.release?.(spaceId)
    },
    async dispose() {
      const closing = [...sources.values()].map((source) => source.dispose?.())
      sources.clear()
      await Promise.all(closing)
    },
  }
}

export const etagOf = (blob: string) => `"${blob}"`

export function createSnapshotSource(deps: {
  readonly store: Pick<SpaceStore, "get" | "revision" | "subscribe">
  readonly blobs: Pick<SpaceBlobs, "open">
}): SpaceSource<"snapshot"> {
  return {
    kind: "snapshot",
    async serve({ space, path, method, headers }) {
      if (space.source.kind !== "snapshot") {
        return { kind: "unavailable", reason: "this Space is not served by a snapshot" }
      }
      const number = space.source.revision
      if (number === null) return { kind: "not-found" }
      const revision = deps.store.revision(spaceIdOf(space.botId, space.slug), number)
      const file = revision?.files[path]
      if (file === undefined) return { kind: "not-found" }
      const etag = etagOf(file.blob)
      const ifNoneMatch = headerValue(headers, "if-none-match")
      const headersOut: (readonly [string, string])[] = [
        ["content-type", file.type],
        ["etag", etag],
      ]
      if (ifNoneMatch?.split(",").some((tag) => tag.trim() === etag) === true) {
        return { kind: "response", status: 304, headers: headersOut, body: null }
      }
      return {
        kind: "response",
        status: 200,
        headers: headersOut,
        body: method === "HEAD" ? null : deps.blobs.open(file.blob),
      }
    },
    subscribe(space, listener) {
      const spaceId = spaceIdOf(space.botId, space.slug)
      const revisionOf = () => {
        const source = deps.store.get(spaceId)?.source
        return source?.kind === "snapshot" ? source.revision : null
      }
      let revision = revisionOf()
      return deps.store.subscribe((change) => {
        if (change.kind !== "space" || change.spaceId !== spaceId) return
        const next = revisionOf()
        if (next === revision) return
        revision = next
        listener()
      })
    },
  }
}
