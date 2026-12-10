import type { Duplex } from "node:stream"
import type { SpaceRecord, SpaceViewer } from "./shared/spaces"

export interface SpaceContentRequest {
  readonly space: SpaceRecord
  readonly path: string
  readonly query: string
  readonly method: string
  readonly headers: readonly (readonly [string, string])[]
  readonly body: ReadableStream<Uint8Array> | null
  readonly viewer: SpaceViewer
  readonly prefix: string
  readonly signal: AbortSignal
}

export type SpaceContentResult =
  | {
      readonly kind: "response"
      readonly status: number
      readonly headers: readonly (readonly [string, string])[]
      readonly body: ReadableStream<Uint8Array> | null
    }
  | { readonly kind: "too-large" }
  | { readonly kind: "not-found" }
  | { readonly kind: "unavailable"; readonly reason: string }

export interface SpaceUpgradeRequest {
  readonly space: SpaceRecord
  readonly path: string
  readonly query: string
  readonly headers: readonly (readonly [string, string])[]
  readonly viewer: SpaceViewer
  readonly prefix: string
  readonly signal: AbortSignal
}

export type SpaceUpgradeResult =
  | { readonly kind: "upgraded" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "rejected"; readonly message: string }

export interface SpaceSource<Kind extends string = string> {
  readonly kind: Kind
  serve(request: SpaceContentRequest): Promise<SpaceContentResult>
  upgrade?(
    request: SpaceUpgradeRequest,
    client: Duplex,
    head: Uint8Array,
  ): Promise<SpaceUpgradeResult>
  subscribe?(space: SpaceRecord, listener: () => void): () => void
  release?(spaceId: string): void
  dispose?(): void | Promise<void>
}
