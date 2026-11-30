declare const secret: { use<T>(work: (bytes: Uint8Array) => T): Promise<T> }
declare const SecretBytes: { from(bytes: Uint8Array): unknown }
declare const provider: { verify(check: unknown, signal: AbortSignal): Promise<unknown> }

export async function header(signal: AbortSignal) {
  const key = await secret.use((bytes) => new TextDecoder().decode(bytes))
  SecretBytes.from(new Uint8Array())
  await provider.verify({}, signal)
  return key
}
