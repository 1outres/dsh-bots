export function register(host: { agentPresets: { register(preset: object): unknown } }) {
  return host.agentPresets.register({})
}

const queues = new Map<string, Promise<unknown>>()

export function enqueue<T>(botId: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(botId) ?? Promise.resolve()).then(work)
  queues.set(botId, next)
  return next
}
