import { request as httpsRequest } from "node:https"
import { RequestFailure } from "./failure"

export interface HttpRequest {
  readonly method: "GET" | "POST"
  readonly url: URL
  readonly headers: Readonly<Record<string, string>>
  readonly body?: Uint8Array
}

export interface HttpResponse {
  readonly status: number
  readonly body: Uint8Array
}

export interface Transport {
  request(request: HttpRequest, signal: AbortSignal): Promise<HttpResponse>
}

export const REQUEST_TIMEOUT_MS = 30_000
export const MAX_RESPONSE_BYTES = 32 * 1024 * 1024

export const httpsTransport: Transport = {
  request(request, signal) {
    return new Promise<HttpResponse>((resolve, reject) => {
      let settled = false
      const fail = (error: Error) => {
        if (settled) return
        settled = true
        reject(error)
      }
      const call = httpsRequest(
        request.url,
        {
          method: request.method,
          headers: request.headers,
          signal,
          timeout: REQUEST_TIMEOUT_MS,
        },
        (response) => {
          const status = response.statusCode ?? 0
          const chunks: Buffer[] = []
          let total = 0
          response.on("data", (chunk: Buffer) => {
            total += chunk.length
            if (total > MAX_RESPONSE_BYTES) {
              response.destroy(new RequestFailure("too-large"))
              return
            }
            chunks.push(chunk)
          })
          response.on("error", (error: Error) => {
            fail(error instanceof RequestFailure ? error : new RequestFailure("unreachable"))
          })
          response.on("end", () => {
            if (settled) return
            const joined = Buffer.concat(chunks)
            for (const chunk of chunks) chunk.fill(0)
            const body = new Uint8Array(joined.length)
            body.set(joined)
            joined.fill(0)
            settled = true
            resolve({ status, body })
          })
        },
      )
      call.on("timeout", () => call.destroy(new RequestFailure("timeout")))
      call.on("error", (error: Error) => {
        if (error instanceof RequestFailure) {
          fail(error)
          return
        }
        if (error.name === "AbortError") {
          fail(new RequestFailure("aborted"))
          return
        }
        fail(new RequestFailure("unreachable"))
      })
      if (request.body !== undefined) call.write(request.body)
      call.end()
    })
  },
}
