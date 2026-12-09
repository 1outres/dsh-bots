export interface ServerEndpoints {
  readonly server: string
  readonly api: string
  readonly identity: string
}

const CLOUD: Readonly<Record<string, { readonly api: string; readonly identity: string }>> = {
  "https://vault.bitwarden.com": {
    api: "https://api.bitwarden.com",
    identity: "https://identity.bitwarden.com",
  },
  "https://vault.bitwarden.eu": {
    api: "https://api.bitwarden.eu",
    identity: "https://identity.bitwarden.eu",
  },
}

export function serverEndpoints(value: string): ServerEndpoints {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("the server URL is not valid")
  }
  if (url.protocol !== "https:") throw new Error("the server URL must be https")
  if (
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.hostname === ""
  ) {
    throw new Error("the server URL must not have a user name, a password, a query or a fragment")
  }
  const path = url.pathname.replace(/\/+$/, "")
  const server = `${url.origin}${path}`
  const cloud = CLOUD[server]
  if (cloud !== undefined) return { server, ...cloud }
  return { server, api: `${server}/api`, identity: `${server}/identity` }
}

export function serverHost(value: string): string {
  return new URL(value).hostname
}
