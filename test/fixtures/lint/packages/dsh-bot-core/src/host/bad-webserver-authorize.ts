export function listen(events: { on(name: string, f: () => void): void }) {
  events.on("webserver/authorize", () => {})
}
