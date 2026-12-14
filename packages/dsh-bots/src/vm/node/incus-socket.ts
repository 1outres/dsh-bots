import { request } from "node:http"
import { CONFIG_BOT_ID, CONFIG_OWNER } from "../host/backend/tags"
import { type LocalIncus, LocalIncusMissingError } from "../host/local-host"

interface Envelope {
  readonly type?: string
  readonly error?: string
  readonly error_code?: number
  readonly metadata?: unknown
}

const TIMEOUT_MS = 30_000

type Fields = Readonly<Record<string, unknown>>

const fieldsOf = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {}

const textsOf = (value: unknown): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(fieldsOf(value)).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  )

export function createLocalIncus(socket: string): LocalIncus {
  function call(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; envelope: Envelope }> {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : JSON.stringify(body)
      const req = request(
        {
          socketPath: socket,
          method,
          path,
          headers: payload === undefined ? {} : { "content-type": "application/json" },
          timeout: TIMEOUT_MS,
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on("data", (chunk: Buffer) => chunks.push(chunk))
          res.on("end", () => {
            try {
              resolve({
                status: res.statusCode ?? 0,
                envelope: JSON.parse(Buffer.concat(chunks).toString("utf8")) as Envelope,
              })
            } catch (error) {
              reject(
                new Error(`Incus at ${socket} answered ${method} ${path} with no JSON`, {
                  cause: error,
                }),
              )
            }
          })
          res.on("error", reject)
        },
      )
      req.on("timeout", () =>
        req.destroy(new Error(`Incus at ${socket} did not answer ${method} ${path}`)),
      )
      req.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") reject(new LocalIncusMissingError(socket))
        else reject(new Error(`Incus at ${socket}: ${error.message}`, { cause: error }))
      })
      if (payload !== undefined) req.write(payload)
      req.end()
    })
  }

  async function ok(method: string, path: string, body?: unknown): Promise<unknown> {
    const { status, envelope } = await call(method, path, body)
    if (envelope.type === "error" || status >= 400) {
      throw new Error(`Incus refused ${method} ${path}: ${envelope.error ?? `HTTP ${status}`}`)
    }
    return envelope.metadata
  }

  return {
    async server() {
      const meta = fieldsOf(await ok("GET", "/1.0"))
      const address = textsOf(meta.config)["core.https_address"]
      return {
        trusted: meta.auth === "trusted",
        fingerprint: String(fieldsOf(meta.environment).certificate_fingerprint ?? ""),
        httpsAddress: address === undefined || address === "" ? undefined : address,
      }
    },
    async ownedInstances(owner) {
      const list = await ok("GET", "/1.0/instances?all-projects=true&recursion=1")
      if (!Array.isArray(list)) return []
      return list.flatMap((item) => {
        const instance = fieldsOf(item)
        const config = textsOf(instance.config)
        const botId = config[CONFIG_BOT_ID]
        if (config[CONFIG_OWNER] !== owner || botId === undefined) return []
        return [{ project: String(instance.project ?? "default"), botId }]
      })
    },
    async projectConfig(project) {
      const { status, envelope } = await call("GET", `/1.0/projects/${encodeURIComponent(project)}`)
      if (status === 404) return undefined
      if (envelope.type === "error" || status >= 400) {
        throw new Error(`Incus refused to show the project ${project}: ${envelope.error ?? status}`)
      }
      return textsOf(fieldsOf(envelope.metadata).config)
    },
    async listenHttps(address) {
      await ok("PATCH", "/1.0", { config: { "core.https_address": address } })
    },
    async issueToken(clientName, project, addresses) {
      const server = fieldsOf(await ok("GET", "/1.0"))
      const operation = fieldsOf(
        await ok("POST", "/1.0/certificates", {
          name: clientName,
          type: "client",
          restricted: true,
          projects: [project],
          token: true,
        }),
      )
      const meta = fieldsOf(operation.metadata)
      const secret = meta.secret
      if (typeof secret !== "string" || secret === "") {
        throw new Error("Incus made a trust token but did not return its secret")
      }
      const fingerprint =
        typeof meta.fingerprint === "string" && meta.fingerprint !== ""
          ? meta.fingerprint
          : String(fieldsOf(server.environment).certificate_fingerprint ?? "")
      const token = {
        client_name: clientName,
        fingerprint,
        addresses,
        secret,
        expires_at: typeof meta.expiresAt === "string" ? meta.expiresAt : "0001-01-01T00:00:00Z",
      }
      return Buffer.from(JSON.stringify(token)).toString("base64")
    },
  }
}
