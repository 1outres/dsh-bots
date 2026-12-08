export interface FakeDriveFileSpec {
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
}

export interface FakeDriveResource {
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
}

export interface FakeDrive {
  readonly files: Map<string, FakeDriveFileSpec>
  readonly drives: Map<string, { readonly id: string; readonly name: string }>
  createFile(
    account: { readonly email: string; readonly name: string },
    spec: FakeDriveFileSpec,
  ): FakeDriveFileSpec & { readonly id: string }
  createDrive(
    account: { readonly email: string; readonly name: string },
    name: string,
  ): { readonly id: string; readonly name: string }
  rename(fileId: string, name: string): FakeDriveFileSpec
  share(
    fileId: string,
    permission: {
      readonly type: string
      readonly role: string
      readonly emailAddress?: string
      readonly domain?: string
      readonly displayName?: string
    },
  ): { readonly id: string }
  resource(
    account: { readonly email: string; readonly name: string },
    file: FakeDriveFileSpec,
  ): FakeDriveResource
  root(account: { readonly email: string; readonly name: string }): FakeDriveResource
}

export function createFakeDrive(): FakeDrive
