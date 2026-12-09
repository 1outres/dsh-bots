import { readFileSync } from "node:fs"
import { request as httpsRequest } from "node:https"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
export const caPath = join(here, "..", "..", "vaultwarden-ca.pem")

function ca() {
  return readFileSync(caPath)
}

export function request({ method, url, headers = {}, body }) {
  const target = new URL(url)
  const payload = body === undefined ? undefined : Buffer.from(body)
  const sendHeaders = { ...headers }
  if (payload) sendHeaders["content-length"] = String(payload.length)
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        method,
        hostname: target.hostname,
        port: target.port || 443,
        path: target.pathname + target.search,
        headers: sendHeaders,
        ca: ca(),
        timeout: 30000,
      },
      (res) => {
        const chunks = []
        res.on("data", (chunk) => chunks.push(chunk))
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        )
      },
    )
    req.on("timeout", () => req.destroy(new Error("timeout")))
    req.on("error", reject)
    if (payload) req.write(payload)
    req.end()
  })
}

export async function postJson(url, value, headers = {}) {
  return request({
    method: "POST",
    url,
    headers: {
      "content-type": "application/json; charset=utf-8",
      accept: "application/json",
      ...headers,
    },
    body: JSON.stringify(value),
  })
}

export async function getJson(url, headers = {}) {
  return request({ method: "GET", url, headers: { accept: "application/json", ...headers } })
}

export function formBody(fields) {
  return Object.entries(fields)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&")
}

export function expectOk(response, what) {
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`${what} failed: ${response.status} ${response.text.slice(0, 400)}`)
  }
  return response.text ? JSON.parse(response.text) : undefined
}
