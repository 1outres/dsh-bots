export type FileAddress =
  | {
      readonly scope: "session"
      readonly sessionId: string
      readonly path: string
      readonly hostId?: string
    }
  | { readonly scope: "absolute"; readonly path: string }

const FILE_ADDRESS_PREFIX = "dsh-resource://file/"

export const SESSION_FILE_PATTERN = "dsh-resource://file/session/**"

function isDriveSegment(segment: string | undefined): boolean {
  return segment !== undefined && /^[A-Za-z]:$/.test(segment)
}

function hostOf(address: string, end: number): string | undefined {
  if (end === -1 || address[end] !== "?") return undefined
  const [query = ""] = address.slice(end + 1).split("#", 1)
  const host = query.split("&").find((part) => part.startsWith("host="))
  const id = host === undefined ? "" : decodeURIComponent(host.slice("host=".length))
  return id === "" ? undefined : id
}

export function parseFileAddress(address: string): FileAddress | undefined {
  try {
    if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined
    const end = address.search(/[?#]/)
    const [scope, ...rest] = address
      .slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end)
      .split("/")
    if (scope === "session") {
      const [id, ...segments] = rest
      if (id === undefined || id === "" || segments.length === 0) return undefined
      const hostId = hostOf(address, end)
      return {
        scope,
        sessionId: decodeURIComponent(id),
        path: segments.map(decodeURIComponent).join("/"),
        ...(hostId === undefined ? {} : { hostId }),
      }
    }
    if (scope === "absolute") {
      const unc = rest[0] === "" && rest.length > 1
      const segments = (unc ? rest.slice(1) : rest).map(decodeURIComponent)
      if (segments.length === 0 || segments[0] === "") return undefined
      if (unc) return { scope, path: `//${segments.join("/")}` }
      return {
        scope,
        path: isDriveSegment(segments[0]) ? segments.join("/") : `/${segments.join("/")}`,
      }
    }
    return undefined
  } catch {
    return undefined
  }
}

export interface BotFileTarget {
  readonly sessionId: string
  readonly path: string
}

export function botFileTarget(
  address: string,
  isBotSession: (sessionId: string) => boolean,
): BotFileTarget | undefined {
  const parsed = parseFileAddress(address)
  if (parsed?.scope !== "session" || parsed.path === "" || parsed.hostId !== undefined) {
    return undefined
  }
  return isBotSession(parsed.sessionId)
    ? { sessionId: parsed.sessionId, path: parsed.path }
    : undefined
}

export function baseName(path: string): string {
  const trimmed = path.replace(/\/+$/, "")
  const name = trimmed.slice(trimmed.lastIndexOf("/") + 1)
  return name === "" ? path : name
}
