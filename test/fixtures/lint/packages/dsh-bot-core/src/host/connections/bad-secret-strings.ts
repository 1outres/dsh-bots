declare const secret: { use<T>(work: (bytes: Uint8Array) => T): Promise<T> }
declare const SecretBytes: { from(bytes: Uint8Array): unknown }

export async function leak() {
  await secret.use((bytes) => new TextDecoder().decode(bytes))
  await secret.use((bytes) => `${bytes}`)
  return SecretBytes.from(new Uint8Array())
}
