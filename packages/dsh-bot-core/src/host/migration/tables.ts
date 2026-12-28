export interface ReadTable<V = unknown> {
  get(key: string): V | undefined
  entries(): Iterable<[string, V]>
}

export interface WriteTable<V> extends ReadTable<V> {
  put(key: string, value: V): Promise<void>
}

export interface CredentialRecord {
  readonly kind: string
  readonly payload?: unknown
}

export type ReadCredential = (key: string) => Promise<CredentialRecord | undefined>
