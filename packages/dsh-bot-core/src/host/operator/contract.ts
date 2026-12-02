export type OperatorRoute =
  | { readonly via: "main" }
  | { readonly via: "peer"; readonly peerMessages: readonly string[] }

export interface OperatorImage {
  readonly kind: "image"
  readonly name: string
  readonly mediaType: string
  readonly data: Uint8Array
}

export type OperatorAttachment =
  | { readonly kind: "file"; readonly name: string; readonly data: Uint8Array }
  | OperatorImage

export type OperatorMode = "queue" | "steer"

export interface OperatorMessage {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
  readonly text: string
  readonly attachments: readonly OperatorAttachment[]
  readonly mode: OperatorMode
}

export interface OperatorSubagentMessage {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
  readonly text: string
  readonly images: readonly OperatorImage[]
  readonly mode: OperatorMode
}

export interface OperatorInterrupt {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
}
