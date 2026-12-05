export type WorkspacesPage =
  | { readonly kind: "list" }
  | { readonly kind: "workspace"; readonly workspaceId: string }
  | { readonly kind: "connector"; readonly workspaceId: string; readonly connectorId: string }
  | { readonly kind: "accounts"; readonly workspaceId: string; readonly provider: string }

const WORKSPACE = "workspace"
const CONNECTOR = "connector"
const ACCOUNTS = "accounts"

const pathOf = (...parts: readonly string[]) => parts.map(encodeURIComponent).join("/")

export const workspaceDetail = (workspaceId: string): string => pathOf(WORKSPACE, workspaceId)

export const workspaceConnectorDetail = (workspaceId: string, connectorId: string): string =>
  pathOf(WORKSPACE, workspaceId, CONNECTOR, connectorId)

export const workspaceAccountsDetail = (workspaceId: string, provider: string): string =>
  pathOf(WORKSPACE, workspaceId, ACCOUNTS, provider)

export function workspacesPageOf(detail: string | null): WorkspacesPage {
  if (detail === null) return { kind: "list" }
  const parts = detail.split("/").map(decodeURIComponent)
  const [root, workspaceId, kind, id] = parts
  if (root !== WORKSPACE || workspaceId === undefined) return { kind: "list" }
  if (parts.length === 2) return { kind: "workspace", workspaceId }
  if (parts.length === 4 && id !== undefined) {
    if (kind === CONNECTOR) return { kind: "connector", workspaceId, connectorId: id }
    if (kind === ACCOUNTS) return { kind: "accounts", workspaceId, provider: id }
  }
  return { kind: "list" }
}

export function workspacesParentOf(detail: string): string | null {
  const page = workspacesPageOf(detail)
  switch (page.kind) {
    case "connector":
    case "accounts":
      return workspaceDetail(page.workspaceId)
    case "list":
    case "workspace":
      return null
  }
}
