declare const provider: {
  open(account: unknown, signal: AbortSignal): Promise<unknown>
  remove(account: unknown, signal: AbortSignal): Promise<unknown>
  signIn: { begin(request: unknown, signal: AbortSignal): Promise<unknown> }
  verify(check: unknown, signal: AbortSignal): Promise<unknown>
}
declare const attempt: { session: { submit(id: string): Promise<unknown>; end(): Promise<void> } }
declare const SecretBytes: { from(bytes: Uint8Array): unknown }

export async function misuse(signal: AbortSignal) {
  await provider.open({}, signal)
  await provider.remove({}, signal)
  await provider.signIn.begin({}, signal)
  await attempt.session.submit("x")
  await attempt.session.end()
  SecretBytes.from(new Uint8Array())
  await provider.verify({}, signal)
}
