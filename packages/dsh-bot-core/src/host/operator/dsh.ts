import type { BotPrincipal } from "./principal"

export interface DshPeer {
  readonly signal: AbortSignal
  dispose(): Promise<void>
}

export interface DshInvokeRequest {
  readonly namespace: string
  readonly method: string
  readonly args: Readonly<Record<string, unknown>>
  readonly peer: DshPeer
}

export type DshPromptPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "file"; readonly receiptId: string }

export interface DshPromptRequest {
  readonly requestId: string
  readonly sessionId: string
  readonly mode: "queue" | "steer"
  readonly content: readonly DshPromptPart[]
  readonly clientTimeZone: string
}

export type DshSubagentPart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "image"
      readonly mediaType: string
      readonly data: string
      readonly name: string
    }

export interface DshSubagentPromptRequest {
  readonly requestId: string
  readonly childSessionId: string
  readonly delivery: "queue" | "steer"
  readonly content: readonly DshSubagentPart[]
  readonly clientTimeZone: string
}

export interface DshSessionResource {
  readonly kind: "session"
  readonly id: string
}

export interface DshAccessRole {
  readonly name: string
  readonly resource: "session"
  readonly actions: readonly string[]
}

export interface DshAccessBinding {
  readonly role: DshAccessRole
  readonly resource: DshSessionResource
}

export interface DshAccessRequest {
  readonly principal: BotPrincipal
  readonly action: string
  readonly resources: readonly { readonly kind: string; readonly id?: string }[]
}

export interface DshAccessPolicy {
  bindings(principal: BotPrincipal): readonly DshAccessBinding[]
  explain(request: DshAccessRequest): string | undefined
}

export interface DshFileUploads {
  uploadStream(request: {
    readonly sessionId: string
    readonly data: AsyncIterable<Uint8Array>
    readonly name?: string
  }): Promise<{ readonly receiptId: string }>
  uploadImageStream(request: {
    readonly sessionId: string
    readonly data: AsyncIterable<Uint8Array>
    readonly mediaType: string
    readonly name?: string
  }): Promise<{ readonly receiptId: string }>
}
