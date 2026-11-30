declare const provider: { remove(account: unknown, signal: AbortSignal): Promise<unknown> }

export async function remove(signal: AbortSignal) {
  return provider.remove({}, signal)
}
