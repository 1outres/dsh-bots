declare const provider: { open(account: unknown, signal: AbortSignal): Promise<unknown> }

export async function open(signal: AbortSignal) {
  return provider.open({}, signal)
}
