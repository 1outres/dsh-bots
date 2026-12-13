import { RequestFailure, ServerFailure } from "./failure"
import { decodeJson } from "./json"
import { type HttpRequest, MAX_RESPONSE_BYTES, type Transport } from "./transport"

function failureOf(status: number): ServerFailure {
  if (status === 401) return new ServerFailure("unauthorized")
  if (status === 403) return new ServerFailure("forbidden")
  if (status === 404) return new ServerFailure("not-found")
  if (status === 429) return new ServerFailure("rate-limited")
  if (status >= 300 && status < 400) return new ServerFailure("redirect")
  if (status >= 400 && status < 500) return new ServerFailure("refused")
  return new ServerFailure("server")
}

export async function requestJson(
  transport: Transport,
  request: HttpRequest,
  signal: AbortSignal,
): Promise<unknown> {
  const response = await transport.request(request, signal)
  try {
    if (response.body.length > MAX_RESPONSE_BYTES) throw new RequestFailure("too-large")
    if (response.status < 200 || response.status >= 300) throw failureOf(response.status)
    return decodeJson(response.body)
  } finally {
    response.body.fill(0)
  }
}
