declare const provider: {
  signIn: { begin(request: unknown, signal: AbortSignal): Promise<unknown> }
}
declare const session: { submit(id: string): Promise<unknown>; end(): Promise<void> }
declare const SecretBytes: { from(bytes: Uint8Array): unknown }

export async function signIn(signal: AbortSignal) {
  await provider.signIn.begin({}, signal)
  await session.submit("x")
  await session.end()
  return SecretBytes.from(new Uint8Array())
}
