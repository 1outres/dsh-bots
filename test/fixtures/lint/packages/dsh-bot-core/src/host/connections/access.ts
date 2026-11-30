declare const provider: {
  open(account: unknown, signal: AbortSignal): Promise<unknown>
  verify(check: unknown, signal: AbortSignal): Promise<unknown>
}
declare const SecretBytes: { from(bytes: Uint8Array): unknown }

export async function open(signal: AbortSignal) {
  SecretBytes.from(new Uint8Array())
  await provider.verify({}, signal)
  return provider.open({}, signal)
}
