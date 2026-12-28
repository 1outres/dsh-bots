export type TokenRoute =
  | { readonly kind: "exact"; readonly path: string }
  | { readonly kind: "prefix"; readonly path: string }

export type WebAuthPolicy = "anonymous" | "required" | "deny"

export interface TokenRouteRequest {
  readonly url: URL
}

export interface TokenRouteAdmission {
  readonly kind: "allow"
}

const matches = (route: TokenRoute, pathname: string): boolean =>
  route.kind === "exact"
    ? pathname === route.path
    : pathname === route.path || pathname.startsWith(`${route.path}/`)

export function tokenRouteAdmission(
  routes: readonly TokenRoute[],
  request: TokenRouteRequest,
  policy: WebAuthPolicy,
): TokenRouteAdmission | undefined {
  if (policy !== "anonymous") return undefined
  const { pathname } = request.url
  return routes.some((route) => matches(route, pathname)) ? { kind: "allow" } : undefined
}
