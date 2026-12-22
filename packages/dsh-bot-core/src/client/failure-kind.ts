export const DSH_GATEWAY_FAILURE_CODES = [
  "gateway/ambiguous-endpoint",
  "gateway/arguments-invalid",
  "gateway/bad-request",
  "gateway/binding-invalid",
  "gateway/cancelled",
  "gateway/carrier-lost",
  "gateway/context-failed",
  "gateway/context-not-found",
  "gateway/context-unavailable",
  "gateway/definition-unavailable",
  "gateway/input-invalid",
  "gateway/interactions-forbidden",
  "gateway/internal",
  "gateway/invocation-unavailable",
  "gateway/lookup-failed",
  "gateway/lookup-not-found",
  "gateway/lookup-unavailable",
  "gateway/method-unavailable",
  "gateway/peer-disposed",
  "gateway/protocol",
  "gateway/provider-mismatch",
  "gateway/result-invalid",
  "gateway/service-unavailable",
  "gateway/signature-invalid",
  "gateway/uplink-overflow",
] as const

export type DshGatewayFailureCode = (typeof DSH_GATEWAY_FAILURE_CODES)[number]

const GATEWAY_FAILURE_CODES: ReadonlySet<string> = new Set(DSH_GATEWAY_FAILURE_CODES)

export const isGatewayFailureCode = (code: string | undefined): code is DshGatewayFailureCode =>
  code !== undefined && GATEWAY_FAILURE_CODES.has(code)

export type FailureKind = "connection" | "unknown"

export function failureKindOf(_error: unknown, connectionLost = false): FailureKind {
  return connectionLost ? "connection" : "unknown"
}
