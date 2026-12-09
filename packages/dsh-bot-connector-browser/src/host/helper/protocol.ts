export class HelperProtocolError extends Error {
  constructor(what: string) {
    super(`the browser's helper answered ${what}`)
    this.name = "HelperProtocolError"
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export function oneKey(value: Record<string, unknown>): string {
  const keys = Object.keys(value)
  if (keys.length !== 1) throw new HelperProtocolError("a line that is not one answer")
  return keys[0] as string
}
