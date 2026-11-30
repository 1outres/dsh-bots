declare const SecretBytes: { from(bytes: Uint8Array): unknown }
declare const secret: { use<T>(work: (bytes: Uint8Array) => T): Promise<T> }
declare const provider: { verify(check: unknown, signal: AbortSignal): Promise<unknown> }

export async function records(stored: Uint8Array, signal: AbortSignal) {
  const read = SecretBytes.from(stored)
  const decoder = new TextDecoder()
  const written = await secret.use((bytes) => decoder.decode(bytes))
  await provider.verify({}, signal)
  return { read, written }
}
