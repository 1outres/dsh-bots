import type {
  HttpRequest,
  HttpResponse,
  Transport,
} from "../../../src/vault-bitwarden/server/transport"
import type { Fixture } from "./fixtures"

export interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly body?: Uint8Array
  readonly bodyCopy?: Uint8Array
}

const json = (value: unknown, status = 200): HttpResponse => ({
  status,
  body: new Uint8Array(Buffer.from(JSON.stringify(value), "utf8")),
})

export class FakeBitwardenServer implements Transport {
  readonly requests: RecordedRequest[] = []
  readonly issued: string[] = []
  expiresIn = 7200
  tokenProblem: { readonly status: number; readonly body: unknown } | undefined
  profileProblem: { readonly status: number; readonly body: unknown } | undefined
  syncProblem: { readonly status: number; readonly body: unknown } | undefined
  cipherProblem: { readonly status: number; readonly body: unknown } | undefined
  tokenAnswer: Readonly<Record<string, unknown>> | undefined
  profileAnswer: Readonly<Record<string, unknown>> | undefined
  syncAnswer: Readonly<Record<string, unknown>> | undefined
  cipherAnswers = new Map<string, Readonly<Record<string, unknown>>>()
  private latest = ""

  constructor(readonly fixture: Fixture) {}

  get loginCount(): number {
    return this.requests.filter((request) => request.url.endsWith("/connect/token")).length
  }

  async request(request: HttpRequest, signal: AbortSignal): Promise<HttpResponse> {
    if (signal.aborted) throw new Error("aborted")
    this.requests.push({
      method: request.method,
      url: request.url.href,
      headers: { ...request.headers },
      body: request.body,
      bodyCopy: request.body === undefined ? undefined : new Uint8Array(request.body),
    })
    const url = request.url
    if (url.pathname.endsWith("/connect/token")) {
      if (this.tokenProblem !== undefined) {
        return json(this.tokenProblem.body, this.tokenProblem.status)
      }
      this.latest = `access-token-${this.issued.length + 1}`
      this.issued.push(this.latest)
      const answer = {
        ...(this.tokenAnswer ?? this.fixture.token),
        access_token: this.latest,
        expires_in: this.expiresIn,
      }
      return json(answer)
    }
    if (request.headers.authorization !== `Bearer ${this.latest}`) {
      return json({ error: "unauthorized" }, 401)
    }
    if (url.pathname.endsWith("/api/accounts/profile")) {
      if (this.profileProblem !== undefined) {
        return json(this.profileProblem.body, this.profileProblem.status)
      }
      return json(this.profileAnswer ?? this.fixture.profile)
    }
    if (url.pathname.endsWith("/api/sync")) {
      if (this.syncProblem !== undefined) {
        return json(this.syncProblem.body, this.syncProblem.status)
      }
      return json(this.syncAnswer ?? this.fixture.sync)
    }
    const match = /\/api\/ciphers\/([^/]+)$/.exec(url.pathname)
    if (match !== null) {
      if (this.cipherProblem !== undefined) {
        return json(this.cipherProblem.body, this.cipherProblem.status)
      }
      const itemId = decodeURIComponent(match[1] as string)
      const answer = this.cipherAnswers.get(itemId)
      if (answer !== undefined) return json(answer)
      const known = Object.values(this.fixture.plaintext.items).some((item) => item.id === itemId)
      if (!known) return json({ error: "not found" }, 404)
      return json(this.fixture.cipher(itemId))
    }
    return json({ error: "not found" }, 404)
  }
}

export function decodeBody(body: Uint8Array): string {
  return new TextDecoder().decode(body)
}
