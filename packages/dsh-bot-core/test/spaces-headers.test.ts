import { createHash } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  apiHeaders,
  contentHeaders,
  contentPolicy,
  hostSourceOf,
  preflightHeaders,
  relayRequestHeaders,
  relayUpgradeRequestHeaders,
  runtimeHeaders,
  wrapperHeaders,
} from "../src/host/spaces/headers"
import { WRAPPER_TEXTS } from "../src/host/spaces/texts"
import { WRAPPER_SCRIPT, wrapperHtml } from "../src/host/spaces/wrapper"
import { SPACE_SANDBOX } from "../src/shared/spaces"

const TOKEN = "A".repeat(43)

describe("Space headers", () => {
  it("takes the source from the Host header and refuses odd ones", () => {
    expect(hostSourceOf("dsh.example:8443")).toBe("dsh.example:8443")
    expect(hostSourceOf("[::1]:3080")).toBe("[::1]:3080")
    expect(hostSourceOf(undefined)).toBeUndefined()
    expect(hostSourceOf("evil.example; script-src *")).toBeUndefined()
    expect(hostSourceOf("a b")).toBeUndefined()
  })

  it("confines the content to its own path, never 'self', and lets it reach outside", () => {
    const policy = contentPolicy("dsh.example", TOKEN)
    const base = `dsh.example/bot-spaces/s/${TOKEN}/`
    expect(policy).toContain(`sandbox ${SPACE_SANDBOX};`)
    expect(policy).toContain(`default-src ${base} https: http: data: blob:;`)
    expect(policy).toContain(
      `connect-src ${base} dsh.example/bot-spaces/ws https: http: data: blob: wss: ws:;`,
    )
    expect(policy).toContain(`form-action ${base} https: http:;`)
    expect(policy).toContain(
      `script-src ${base} https: http: data: blob: 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval';`,
    )
    expect(policy).toContain(`worker-src ${base} blob: https:;`)
    expect(policy).toContain(`base-uri ${base};`)
    expect(policy).toContain("object-src 'none'")
    expect(policy).toContain("frame-ancestors 'self'")
    expect(policy).not.toContain("allow-same-origin")
    expect(policy).not.toContain("allow-top-navigation")
    expect(policy.replace("frame-ancestors 'self'", "")).not.toContain("'self'")
  })

  it("sends content with the policy, an ETag and no-cache; the API with CORS and no-store", () => {
    expect(
      contentHeaders("h", TOKEN, [
        ["content-type", "text/css"],
        ["etag", '"x"'],
        ["content-length", "3"],
        ["set-cookie", "a=b"],
      ]),
    ).toMatchObject({
      "Cache-Control": "no-cache",
      "content-type": "text/css",
      etag: '"x"',
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    })
    expect(
      contentHeaders("h", TOKEN, [
        ["set-cookie", "a=b"],
        ["content-length", "3"],
      ]),
    ).not.toHaveProperty("set-cookie")
    expect(
      contentHeaders("h", TOKEN, [
        ["set-cookie", "a=b"],
        ["location", "/login"],
      ]),
    ).toMatchObject({ location: `/bot-spaces/s/${TOKEN}/login` })
    expect(apiHeaders()).toMatchObject({
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    })
    expect(runtimeHeaders("h", TOKEN)).toMatchObject({
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      "Content-Type": "text/javascript; charset=utf-8",
    })
    expect(contentHeaders("h", TOKEN, [["content-type", "text/plain"]])).toMatchObject({
      "Access-Control-Allow-Origin": "*",
    })
    expect(preflightHeaders()).toMatchObject({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Max-Age": "600",
    })
    expect(preflightHeaders("x-custom, content-type")).toMatchObject({
      "Access-Control-Allow-Headers": "x-custom, content-type",
    })
    expect(preflightHeaders("x-bad\r\nX-Injected: 1")).toMatchObject({
      "Access-Control-Allow-Headers": "*",
    })
  })

  it("drops the headers the relay writes itself, whatever case the page used", () => {
    const pageHeaders = [
      ["X-DSH-Space-Viewer", "owner"],
      ["X-Forwarded-Prefix", "/elsewhere/"],
      ["Expect", "100-continue"],
      ["Cookie", "dsh=1"],
      ["Accept", "text/plain"],
    ] as const
    expect(relayRequestHeaders(pageHeaders, "public", "/bot-spaces/s/T/", 3000)).toEqual([
      ["Accept", "text/plain"],
      ["host", "127.0.0.1:3000"],
      ["x-dsh-space-viewer", "public"],
      ["x-forwarded-prefix", "/bot-spaces/s/T/"],
    ])
    expect(relayUpgradeRequestHeaders(pageHeaders, "link", "/bot-spaces/s/T/", 3000)).toEqual([
      ["Accept", "text/plain"],
      ["host", "127.0.0.1:3000"],
      ["x-dsh-space-viewer", "link"],
      ["x-forwarded-prefix", "/bot-spaces/s/T/"],
    ])
  })

  it("lets the wrapper run only its fixed script and frame only its Space", () => {
    const hash = createHash("sha256").update(WRAPPER_SCRIPT).digest("base64")
    const policy = wrapperHeaders("h", TOKEN, hash)["Content-Security-Policy"]
    expect(policy).toContain(`script-src 'sha256-${hash}'`)
    expect(policy).toContain(`frame-src h/bot-spaces/s/${TOKEN}/`)
    expect(policy).toContain(`connect-src h/bot-spaces/v/${TOKEN}/_wrap/`)
    expect(policy).toContain("frame-ancestors 'none'")
    const html = wrapperHtml({
      token: TOKEN,
      botName: "<Mia>",
      title: "Plan",
      avatarDataUrl: "data:image/png;base64,AA",
      texts: WRAPPER_TEXTS.ja,
    })
    expect(html).toContain(`<script>${WRAPPER_SCRIPT}</script>`)
    expect(html).toContain("&lt;Mia&gt; が作ったページです")
    expect(html).toContain(`sandbox="${SPACE_SANDBOX}" referrerpolicy="no-referrer"`)
  })
})
