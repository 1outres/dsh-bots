export interface DshRefusal {
  readonly code: string
  readonly message: string
  readonly reason?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null

export function dshRefusalOf(error: unknown): DshRefusal | undefined {
  if (!isRecord(error) || error.isDSHRemoteError !== true) return undefined
  const { code, message, details } = error
  if (typeof code !== "string" || typeof message !== "string") return undefined
  const reason = isRecord(details) ? details.reason : undefined
  return typeof reason === "string" ? { code, message, reason } : { code, message }
}
