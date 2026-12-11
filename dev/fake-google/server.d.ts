import type { Server } from "node:http"

export interface FakeAccount {
  readonly sub: string
  readonly email: string
  readonly name: string
  readonly messages: Map<
    string,
    { readonly id: string; readonly threadId: string; labelIds: string[] }
  >
  readonly drafts: Map<string, { readonly id: string; readonly message: { readonly id: string } }>
}

export interface FakeEvent {
  readonly id: string
  readonly summary?: string
}

export interface FakeGoogle {
  readonly client: { readonly id: string; readonly secret: string }
  readonly server: Server
  readonly requests: readonly {
    readonly method: string
    readonly path: string
    readonly query: string
  }[]
  readonly accounts: Map<string, FakeAccount>
  driveFile(
    email: string,
    spec: {
      readonly name: string
      readonly mimeType?: string
      readonly content?: string | Uint8Array
      readonly text?: string
      readonly sheets?: readonly {
        readonly title: string
        readonly values: readonly (readonly string[])[]
      }[]
      readonly parents?: readonly string[]
      readonly driveId?: string
      readonly unknown?: boolean
      readonly missingParents?: boolean
    },
  ): { readonly id: string }
  driveShare(
    fileId: string,
    permission: {
      readonly type: string
      readonly role: string
      readonly emailAddress?: string
      readonly domain?: string
      readonly displayName?: string
    },
  ): { readonly id: string }
  driveRename(fileId: string, name: string): void
  driveRoot(email: string): {
    readonly id: string
    readonly name: string
    readonly mimeType: string
    readonly parents?: readonly string[]
  }
  driveCreate(email: string, name: string): { readonly id: string; readonly name: string }
  driveFiles(email: string): readonly {
    readonly id: string
    readonly name: string
    readonly mimeType: string
    readonly size?: string
    readonly version: string
    readonly ownedByMe: boolean
    readonly shared: boolean
    readonly trashed: boolean
    readonly parents: readonly string[]
    readonly driveId?: string
  }[]
  deliver(
    email: string,
    message: {
      readonly from: string
      readonly subject: string
      readonly text: string
      readonly html?: string
      readonly to?: string
      readonly verified?: boolean
      readonly authenticationResults?: string
      readonly threadId?: string
    },
  ): { readonly id: string; readonly threadId: string }
  createDraft(
    email: string,
    raw: string,
    threadId?: string,
  ): { readonly id: string; readonly messageId: string; readonly threadId: string }
  listen(port?: number, host?: string): Promise<string>
  close(): Promise<void>
  sent(
    email: string,
  ): readonly { readonly id: string; readonly threadId: string; readonly raw: string }[]
  insertEvent(email: string, body: Record<string, unknown>, organizer: string): FakeEvent
  expireHistory(email: string): void
  changePassword(email: string): void
  expireAccessTokens(): void
}

export function createFakeGoogle(options?: {
  readonly clientId?: string
  readonly clientSecret?: string
  readonly accounts?: readonly {
    readonly sub: string
    readonly email: string
    readonly name: string
  }[]
  readonly accessTokenSeconds?: number
}): FakeGoogle
