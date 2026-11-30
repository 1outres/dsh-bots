declare const provider: { verify(check: unknown, signal: AbortSignal): Promise<unknown> }
declare const SecretBytes: { from(bytes: Uint8Array): unknown }
declare const secret: { use<T>(work: (bytes: Uint8Array) => T): Promise<T> }

export async function connect(signal: AbortSignal) {
  const key = SecretBytes.from(new Uint8Array())
  await provider.verify({ key }, signal)
  return secret.use((bytes) => new TextDecoder().decode(bytes))
}
