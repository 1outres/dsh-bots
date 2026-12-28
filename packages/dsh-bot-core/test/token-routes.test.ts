import { describe, expect, it } from "vitest"
import {
  type TokenRoute,
  tokenRouteAdmission,
  type WebAuthPolicy,
} from "../src/host/web-server/token-routes"

const spaceRoutes: readonly TokenRoute[] = [
  { kind: "prefix", path: "/bot-spaces" },
  { kind: "exact", path: "/bot-spaces/ws" },
]

const decide = (routes: readonly TokenRoute[], url: string, policy: WebAuthPolicy) =>
  tokenRouteAdmission(routes, { url: new URL(url, "https://dsh.example") }, policy)

describe("token routes", () => {
  it("admits an anonymous request to each path a token guards", () => {
    for (const path of [
      "/bot-spaces",
      "/bot-spaces/",
      "/bot-spaces/v/x/",
      "/bot-spaces/s/x/index.html",
      "/bot-spaces/s/x/_dsh/space.js",
      "/bot-spaces/ws",
      "/bot-spaces/ws?token=t&path=p",
    ]) {
      expect(decide(spaceRoutes, path, "anonymous")).toEqual({ kind: "allow" })
    }
  })

  it.each(["required", "deny"] as const)(
    "leaves a token path to DSH when the policy is %s",
    (policy) => {
      expect(decide(spaceRoutes, "/bot-spaces/s/x/", policy)).toBeUndefined()
    },
  )

  it("leaves a path outside the token routes to DSH", () => {
    for (const path of ["/api", "/bot-spacesx", "/"]) {
      expect(decide(spaceRoutes, path, "anonymous")).toBeUndefined()
    }
  })

  it("matches an exact route only on its own path", () => {
    const routes: readonly TokenRoute[] = [{ kind: "exact", path: "/exact" }]
    expect(decide(routes, "/exact", "anonymous")).toEqual({ kind: "allow" })
    expect(decide(routes, "/exact/", "anonymous")).toBeUndefined()
    expect(decide(routes, "/exact/child", "anonymous")).toBeUndefined()
  })

  it("matches a prefix route on its path and on every path below it", () => {
    const routes: readonly TokenRoute[] = [{ kind: "prefix", path: "/prefix" }]
    expect(decide(routes, "/prefix", "anonymous")).toEqual({ kind: "allow" })
    expect(decide(routes, "/prefix/", "anonymous")).toEqual({ kind: "allow" })
    expect(decide(routes, "/prefix/child", "anonymous")).toEqual({ kind: "allow" })
    expect(decide(routes, "/prefixx", "anonymous")).toBeUndefined()
  })
})
