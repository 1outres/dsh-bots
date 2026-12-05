export type SessionLink =
  | { readonly kind: "root" }
  | { readonly kind: "subagent"; readonly parent?: string | undefined }

export interface SessionRootDeps {
  session(sessionId: string): SessionLink | undefined
  readonly maxDepth: number
}

export function rootSessionOf(deps: SessionRootDeps, sessionId: string): string | undefined {
  let current = sessionId
  for (let depth = 0; ; depth += 1) {
    const session = deps.session(current)
    if (session === undefined) return undefined
    if (session.kind === "root") return current
    if (session.parent === undefined || depth >= deps.maxDepth) return undefined
    current = session.parent
  }
}
