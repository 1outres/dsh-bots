export type OperatorRoute =
  | { readonly via: "main" }
  | { readonly via: "peer"; readonly peerMessages: readonly string[] }

export type OperatorAttachment =
  | { readonly kind: "file"; readonly name: string; readonly data: Uint8Array }
  | {
      readonly kind: "image"
      readonly name: string
      readonly mediaType: string
      readonly data: Uint8Array
    }

export type OperatorMode = "queue" | "steer"

export interface OperatorMessage {
  readonly botId: string
  readonly sessionId: string
  readonly route: OperatorRoute
  readonly text: string
  readonly attachments: readonly OperatorAttachment[]
  readonly mode: OperatorMode
}
