import { mkdtempSync, rmSync } from "node:fs"
import { createServer, type Server } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { LocalIncusMissingError } from "../../src/vm/host/local-host"
import { createLocalIncus } from "../../src/vm/node/incus-socket"

const servers: Server[] = []
const dirs: string[] = []

afterEach(() => {
  for (const server of servers.splice(0)) server.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function fakeIncus(): Promise<{
  socket: string
  requests: string[]
  config: Record<string, string>
}> {
  const dir = mkdtempSync(join(tmpdir(), "dsh-incus-"))
  dirs.push(dir)
  const socket = join(dir, "unix.socket")
  const requests: string[] = []
  const config: Record<string, string> = {}
  const server = createServer((req, res) => {
    let body = ""
    req.on("data", (chunk) => {
      body += chunk
    })
    req.on("end", () => {
      requests.push(`${req.method} ${req.url}${body === "" ? "" : ` ${body}`}`)
      const send = (status: number, value: object) => {
        res.writeHead(status, { "content-type": "application/json" })
        res.end(JSON.stringify(value))
      }
      if (req.method === "GET" && req.url === "/1.0") {
        return send(200, {
          type: "sync",
          metadata: {
            auth: "trusted",
            config,
            environment: { certificate_fingerprint: "e".repeat(64) },
          },
        })
      }
      if (req.method === "PATCH" && req.url === "/1.0") {
        Object.assign(config, JSON.parse(body).config)
        return send(200, { type: "sync", metadata: {} })
      }
      if (req.url === "/1.0/instances?all-projects=true&recursion=1") {
        return send(200, {
          type: "sync",
          metadata: [
            {
              project: "dsh-bots",
              config: { "user.dsh-bot.owner": "o1", "user.dsh-bot.id": "b1" },
            },
            { project: "lab", config: { "user.dsh-bot.owner": "o2", "user.dsh-bot.id": "b2" } },
            { project: "default", config: {} },
          ],
        })
      }
      if (req.url === "/1.0/projects/dsh-bots") {
        return send(200, { type: "sync", metadata: { config: { "user.dsh-bots.pool": "dsh" } } })
      }
      if (req.url?.startsWith("/1.0/projects/")) {
        return send(404, { type: "error", error: "Project not found", error_code: 404 })
      }
      if (req.method === "POST" && req.url === "/1.0/certificates") {
        return send(202, {
          type: "async",
          metadata: {
            metadata: { secret: "s3cret", fingerprint: "e".repeat(64), addresses: [":8443"] },
          },
        })
      }
      send(404, { type: "error", error: "not found", error_code: 404 })
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(socket, resolve))
  return { socket, requests, config }
}

describe("Incus over this machine's Unix socket", () => {
  it("reads the server, this installation's VMs and a project's settings", async () => {
    const { socket } = await fakeIncus()
    const incus = createLocalIncus(socket)
    expect(await incus.server()).toEqual({
      trusted: true,
      fingerprint: "e".repeat(64),
      httpsAddress: undefined,
    })
    expect(await incus.ownedInstances("o1")).toEqual([{ project: "dsh-bots", botId: "b1" }])
    expect(await incus.projectConfig("dsh-bots")).toEqual({ "user.dsh-bots.pool": "dsh" })
    expect(await incus.projectConfig("nope")).toBeUndefined()
  })

  it("turns on HTTPS and issues a trust token restricted to one project", async () => {
    const { socket, requests } = await fakeIncus()
    const incus = createLocalIncus(socket)
    await incus.listenHttps("127.0.0.1:8443")
    expect((await incus.server()).httpsAddress).toBe("127.0.0.1:8443")
    const token = JSON.parse(
      Buffer.from(
        await incus.issueToken("dsh-bots@pc", "dsh-bots", ["127.0.0.1:8443"]),
        "base64",
      ).toString(),
    )
    expect(token).toEqual({
      client_name: "dsh-bots@pc",
      fingerprint: "e".repeat(64),
      addresses: ["127.0.0.1:8443"],
      secret: "s3cret",
      expires_at: "0001-01-01T00:00:00Z",
    })
    expect(requests).toContain(
      'POST /1.0/certificates {"name":"dsh-bots@pc","type":"client","restricted":true,"projects":["dsh-bots"],"token":true}',
    )
  })

  it("says there is no Incus when the socket is missing", async () => {
    await expect(createLocalIncus("/nonexistent/unix.socket").server()).rejects.toBeInstanceOf(
      LocalIncusMissingError,
    )
  })
})
