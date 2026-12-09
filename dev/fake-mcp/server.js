import { createHash } from "node:crypto"
import { createServer } from "node:http"

let sessionCounter = 0
let requestCounter = 100

const echoTool = {
  name: "echo",
  description: "Say the same words back",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  annotations: { readOnlyHint: true },
}

const noteTool = {
  name: "write-note",
  description: "Write a note",
  inputSchema: {
    type: "object",
    properties: { text: { type: "string" } },
    required: ["text"],
  },
  annotations: { readOnlyHint: false },
}

const DEFAULT_TOOLS = [echoTool, noteTool]

const bodyOf = (request) =>
  new Promise((resolve, reject) => {
    const chunks = []
    request.on("data", (chunk) => chunks.push(chunk))
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    request.on("error", reject)
  })

const lowerHeaders = (headers) =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name.toLowerCase(),
      Array.isArray(value) ? value.join(", ") : (value ?? ""),
    ]),
  )

const ACCESS_TOKEN = /^access-\d+$/

const s256 = (verifier) => createHash("sha256").update(verifier).digest("base64url")

export function createFakeAuthServer(options = {}) {
  const state = {
    issuerPath: options.issuerPath ?? "",
    metadataMode: options.metadataMode ?? "insert",
    offerS256: true,
    requireS256: true,
    registration: options.registration !== false,
    authMethods: options.authMethods ?? ["none", "client_secret_post", "client_secret_basic"],
    scopes: options.scopes ?? ["read", "write"],
    issuerOverride: undefined,
    resource: undefined,
    expiresIn: options.expiresIn ?? 3600,
    clients: new Map(),
    registrations: [],
    authorizeRequests: [],
    tokenRequests: [],
    codes: new Map(),
    refreshes: new Map(),
    accessTokens: new Set(),
    issued: 0,
    closed: false,
  }
  let server
  let origin

  const write = (response, status, headers, body) => {
    response.writeHead(status, headers)
    response.end(body)
  }
  const json = (response, status, body, headers = {}) =>
    write(
      response,
      status,
      { "content-type": "application/json", ...headers },
      JSON.stringify(body),
    )
  const issuer = () => `${origin}${state.issuerPath}`
  const issued = (extra = {}) => {
    state.issued += 1
    return { access_token: `access-${state.issued}`, expires_in: state.expiresIn, ...extra }
  }
  const metadataPath = () => {
    const base = state.issuerPath.replace(/\/$/, "")
    switch (state.metadataMode) {
      case "insert":
        return `/.well-known/oauth-authorization-server${base}`
      case "append":
        return `${base}/.well-known/oauth-authorization-server`
      case "oidc":
        return `${base}/.well-known/openid-configuration`
      default:
        throw new Error(`no metadata mode "${state.metadataMode}"`)
    }
  }
  const clientOf = (request) => {
    const header = request.headers.authorization
    if (typeof header === "string" && header.startsWith("Basic ")) {
      const decoded = Buffer.from(header.slice(6), "base64").toString("utf8")
      const at = decoded.indexOf(":")
      const clientId = decodeURIComponent(decoded.slice(0, at))
      const clientSecret = decodeURIComponent(decoded.slice(at + 1))
      return { clientId, clientSecret, method: "client_secret_basic" }
    }
    return {
      clientId: request.form.client_id,
      ...(request.form.client_secret === undefined
        ? {}
        : { clientSecret: request.form.client_secret }),
      method: request.form.client_secret === undefined ? "none" : "client_secret_post",
    }
  }
  const accepts = (client, given) => {
    if (client === undefined) return false
    if (client.tokenEndpointAuthMethod === "none") {
      return given.method === "none" && given.clientId === client.clientId
    }
    if (given.clientId !== client.clientId) return false
    if (given.method !== client.tokenEndpointAuthMethod) return false
    return given.clientSecret === client.clientSecret
  }
  const register = (request) => {
    if (typeof request.body !== "object" || request.body === null) {
      return json(request.response, 400, { error: "invalid_client_metadata" })
    }
    state.registrations.push(request.body)
    const method = request.body.token_endpoint_auth_method ?? "client_secret_basic"
    if (!state.authMethods.includes(method)) {
      return json(request.response, 400, { error: "invalid_client_metadata" })
    }
    const redirects = request.body.redirect_uris
    if (!Array.isArray(redirects) || redirects.length === 0) {
      return json(request.response, 400, { error: "invalid_redirect_uri" })
    }
    const clientId = `client-${state.clients.size + 1}`
    const clientSecret = method === "none" ? undefined : `secret-${state.clients.size + 1}`
    state.clients.set(clientId, {
      clientId,
      ...(clientSecret === undefined ? {} : { clientSecret }),
      tokenEndpointAuthMethod: method,
      redirectUris: redirects,
      name: request.body.client_name,
    })
    return json(request.response, 201, {
      client_id: clientId,
      ...(clientSecret === undefined ? {} : { client_secret: clientSecret }),
      token_endpoint_auth_method: method,
      redirect_uris: redirects,
      grant_types: request.body.grant_types,
      response_types: request.body.response_types,
    })
  }
  const authorize = (request, query) => {
    state.authorizeRequests.push(Object.fromEntries(query))
    const client = state.clients.get(query.get("client_id"))
    const redirectUri = query.get("redirect_uri")
    if (client === undefined || redirectUri === undefined) {
      return json(request.response, 400, { error: "invalid_request" })
    }
    if (!client.redirectUris.includes(redirectUri)) {
      return json(request.response, 400, { error: "invalid_redirect_uri" })
    }
    const challenge = query.get("code_challenge")
    if (challenge === null) return json(request.response, 400, { error: "invalid_request" })
    if (state.requireS256 && query.get("code_challenge_method") !== "S256") {
      return json(request.response, 400, { error: "invalid_request" })
    }
    if (state.resource !== undefined && query.get("resource") !== state.resource) {
      return json(request.response, 400, {
        error: "invalid_target",
        error_description: "the resource does not match",
      })
    }
    const code = `code-${state.codes.size + 1}`
    state.codes.set(code, {
      clientId: client.clientId,
      redirectUri,
      scope: query.get("scope") ?? "",
      challenge,
    })
    const location = new URL(redirectUri)
    location.searchParams.set("code", code)
    const returned = query.get("state")
    if (returned !== null) location.searchParams.set("state", returned)
    return write(request.response, 302, { location: location.href }, "")
  }
  const token = (request) => {
    const given = clientOf(request)
    state.tokenRequests.push({ form: request.form, headers: request.headers })
    const client = state.clients.get(given.clientId)
    if (!accepts(client, given)) return json(request.response, 401, { error: "invalid_client" })
    if (request.form.grant_type === "authorization_code") {
      const found = state.codes.get(request.form.code)
      if (found === undefined || found.clientId !== given.clientId) {
        return json(request.response, 400, { error: "invalid_grant" })
      }
      state.codes.delete(request.form.code)
      if (found.redirectUri !== request.form.redirect_uri) {
        return json(request.response, 400, { error: "invalid_grant" })
      }
      if (s256(request.form.code_verifier ?? "") !== found.challenge) {
        return json(request.response, 400, {
          error: "invalid_grant",
          error_description: "the code verifier does not match",
        })
      }
      const refresh = `refresh-${state.issued + 1}`
      state.refreshes.set(refresh, { clientId: given.clientId, scope: found.scope })
      const answer = issued({ refresh_token: refresh, scope: found.scope })
      state.accessTokens.add(answer.access_token)
      return json(request.response, 200, answer)
    }
    if (request.form.grant_type === "refresh_token") {
      const found = state.refreshes.get(request.form.refresh_token)
      if (found === undefined || found.clientId !== given.clientId) {
        return json(request.response, 400, { error: "invalid_grant" })
      }
      const answer = issued({ scope: found.scope })
      state.accessTokens.add(answer.access_token)
      return json(request.response, 200, answer)
    }
    return json(request.response, 400, { error: "unsupported_grant_type" })
  }

  server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fake")
    const path = url.pathname
    if (path === metadataPath()) {
      return json(response, 200, {
        issuer: state.issuerOverride ?? issuer(),
        authorization_endpoint: `${issuer()}/authorize`,
        token_endpoint: `${issuer()}/token`,
        revocation_endpoint: `${issuer()}/revoke`,
        ...(state.registration ? { registration_endpoint: `${issuer()}/register` } : {}),
        scopes_supported: state.scopes,
        code_challenge_methods_supported: state.offerS256 ? ["S256"] : ["plain"],
        token_endpoint_auth_methods_supported: state.authMethods,
      })
    }
    if (request.method === "POST" && path === `${state.issuerPath}/register`) {
      const raw = await bodyOf(request)
      let body
      try {
        body = JSON.parse(raw)
      } catch {
        return json(response, 400, { error: "invalid_client_metadata" })
      }
      return register({ response, body })
    }
    if (request.method === "GET" && path === `${state.issuerPath}/authorize`) {
      return authorize({ response }, url.searchParams)
    }
    if (request.method === "POST" && path === `${state.issuerPath}/token`) {
      const raw = await bodyOf(request)
      return token({
        response,
        form: Object.fromEntries(new URLSearchParams(raw)),
        headers: lowerHeaders(request.headers),
      })
    }
    return json(response, 404, { error: "not_found" })
  })

  return {
    server,
    get url() {
      return issuer()
    },
    get registrations() {
      return state.registrations
    },
    get authorizeRequests() {
      return state.authorizeRequests
    },
    get tokenRequests() {
      return state.tokenRequests
    },
    get clients() {
      return [...state.clients.values()]
    },
    acceptsToken(value) {
      return state.accessTokens.has(value)
    },
    addClient(client) {
      state.clients.set(client.clientId, {
        clientId: client.clientId,
        ...(client.clientSecret === undefined ? {} : { clientSecret: client.clientSecret }),
        tokenEndpointAuthMethod: client.tokenEndpointAuthMethod ?? "client_secret_post",
        redirectUris: client.redirectUris ?? [],
        name: client.name,
      })
    },
    setMetadataMode(mode) {
      state.metadataMode = mode
    },
    setOfferS256(offered) {
      state.offerS256 = offered
    },
    setRegistration(offered) {
      state.registration = offered
    },
    setAuthMethods(methods) {
      state.authMethods = methods
    },
    setIssuerOverride(value) {
      state.issuerOverride = value
    },
    setResource(value) {
      state.resource = value
    },
    setExpiresIn(seconds) {
      state.expiresIn = seconds
    },
    invalidateTokens() {
      state.accessTokens.clear()
    },
    async listen(port = 0, host = "127.0.0.1") {
      await new Promise((resolve) => server.listen(port, host, resolve))
      origin = `http://${host}:${server.address().port}`
      return origin
    },
    async close() {
      if (state.closed) return
      state.closed = true
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

export function createFakeMcp(options = {}) {
  const path = options.path ?? "/mcp"
  const state = {
    tools: options.tools ?? DEFAULT_TOOLS,
    reply: options.reply ?? "json",
    token: options.token,
    header: options.header,
    oauth: options.oauth,
    forbidden: false,
    forbiddenScope: undefined,
    protocolVersion: options.protocolVersion,
    sessions: new Set(),
    seen: [],
    deleted: [],
    results: new Map(),
    changed: 0,
    notify: false,
    closed: false,
  }
  let server
  let origin

  const textResult = (text) => ({ content: [{ type: "text", text }], isError: false })

  const replyFor = (message) => {
    switch (message.method) {
      case "initialize":
        return {
          protocolVersion: state.protocolVersion ?? message.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: "fake-mcp", version: "1" },
        }
      case "ping":
        return {}
      case "tools/list":
        return { tools: state.tools }
      case "tools/call": {
        const handler = state.results.get(message.params?.name)
        if (handler !== undefined) {
          return typeof handler === "function" ? handler(message.params?.arguments ?? {}) : handler
        }
        return textResult(`called ${message.params?.name}`)
      }
      default:
        return undefined
    }
  }

  const authorized = (headers) => {
    if (state.token === undefined) return true
    const wanted = state.header === undefined ? "authorization" : state.header.toLowerCase()
    const value = headers[wanted] ?? ""
    const expected = state.header === undefined ? `Bearer ${state.token}` : state.token
    return value === expected
  }

  const write = (response, status, headers, body) => {
    response.writeHead(status, headers)
    response.end(body)
  }

  const answer = (response, message, sessionId, initialize) => {
    const reply = replyFor(message)
    if (reply === undefined) {
      write(
        response,
        200,
        {
          "content-type": "application/json",
          ...(sessionId ? { "mcp-session-id": sessionId } : {}),
        },
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: `${message.method} is not supported` },
        }),
      )
      return
    }
    const payload = JSON.stringify({ jsonrpc: "2.0", id: message.id, result: reply })
    if (state.reply === "sse") {
      const lines = []
      if (state.notify) {
        state.notify = false
        state.changed += 1
        lines.push(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })}\n\n`,
        )
      }
      lines.push(`event: message\ndata: ${payload}\n\n`)
      write(
        response,
        200,
        {
          "content-type": "text/event-stream",
          ...(initialize ? { "mcp-session-id": sessionId } : {}),
        },
        lines.join(""),
      )
      return
    }
    write(
      response,
      200,
      {
        "content-type": "application/json",
        ...(initialize ? { "mcp-session-id": sessionId } : {}),
      },
      payload,
    )
  }

  const resourceMetadataOf = () => ({
    resource: state.oauth.resource ?? `${origin}${path}`,
    authorization_servers: state.oauth.authorizationServers ?? [state.oauth.authorizationServer],
    scopes_supported: state.oauth.scopes,
  })

  const acceptsOAuthToken = (headers) => {
    const header = headers.authorization ?? ""
    if (!header.startsWith("Bearer ")) return false
    const token = header.slice(7)
    const accept = state.oauth.acceptToken
    return accept === undefined ? ACCESS_TOKEN.test(token) : accept(token) === true
  }

  server = createServer(async (request, response) => {
    const pathname = request.url?.split("?")[0] ?? ""
    if (state.oauth !== undefined) {
      const root = "/.well-known/oauth-protected-resource"
      const withPath = `${root}${path === "/" ? "" : path}`
      const mode = state.oauth.protectedResource ?? "path"
      const serves =
        state.oauth.metadataPath !== undefined
          ? pathname === state.oauth.metadataPath
          : mode === "path"
            ? pathname === withPath
            : mode === "root"
              ? pathname === root
              : false
      if (serves) {
        write(
          response,
          200,
          { "content-type": "application/json" },
          JSON.stringify(resourceMetadataOf()),
        )
        return
      }
    }
    if (pathname !== path) {
      write(response, 404, { "content-type": "text/plain" }, "not an MCP path")
      return
    }
    const headers = lowerHeaders(request.headers)
    if (state.forbidden) {
      const scope = state.forbiddenScope === undefined ? "" : `, scope="${state.forbiddenScope}"`
      write(
        response,
        403,
        {
          "content-type": "application/json",
          "www-authenticate": `Bearer error="insufficient_scope"${scope}`,
        },
        JSON.stringify({ error: "forbidden" }),
      )
      return
    }
    if (state.oauth !== undefined && !acceptsOAuthToken(headers)) {
      const parameters = ['Bearer realm="fake-mcp"']
      const metadataUrl =
        state.oauth.metadataUrl ??
        (state.oauth.metadataPath === undefined
          ? undefined
          : `${origin}${state.oauth.metadataPath}`)
      if (metadataUrl !== undefined) parameters.push(`resource_metadata="${metadataUrl}"`)
      if (state.oauth.scope !== undefined) parameters.push(`scope="${state.oauth.scope}"`)
      write(
        response,
        401,
        {
          "content-type": "application/json",
          "www-authenticate": parameters.join(", "),
        },
        JSON.stringify({ error: "unauthorized" }),
      )
      return
    }
    if (!authorized(headers)) {
      write(
        response,
        401,
        { "content-type": "application/json", "www-authenticate": 'Bearer realm="fake-mcp"' },
        JSON.stringify({ error: "unauthorized" }),
      )
      return
    }
    if (request.method === "GET") {
      write(response, 405, { "content-type": "text/plain" }, "no stream")
      return
    }
    if (request.method === "DELETE") {
      const session = headers["mcp-session-id"]
      state.deleted.push(session)
      if (session === undefined || !state.sessions.delete(session)) {
        write(response, 404, { "content-type": "text/plain" }, "no such session")
        return
      }
      write(response, 200, {}, "")
      return
    }
    if (request.method !== "POST") {
      write(response, 405, { "content-type": "text/plain" }, "no such method")
      return
    }
    const raw = await bodyOf(request)
    let message
    try {
      message = JSON.parse(raw)
    } catch {
      write(response, 400, { "content-type": "text/plain" }, "not JSON")
      return
    }
    state.seen.push({ headers, body: message })
    const initialize = message.method === "initialize"
    let sessionId = headers["mcp-session-id"]
    if (initialize) {
      sessionId = `session-${++sessionCounter}`
      state.sessions.add(sessionId)
    } else if (sessionId === undefined) {
      write(response, 400, { "content-type": "text/plain" }, "no session")
      return
    } else if (!state.sessions.has(sessionId)) {
      write(response, 404, { "content-type": "text/plain" }, "expired")
      return
    }
    if (message.id === undefined) {
      write(response, 202, {}, "")
      return
    }
    answer(response, message, sessionId, initialize)
  })

  return {
    server,
    get origin() {
      return origin
    },
    get url() {
      return `${origin}${path}`
    },
    get seen() {
      return state.seen
    },
    get deleted() {
      return state.deleted
    },
    get changed() {
      return state.changed
    },
    get sessions() {
      return [...state.sessions]
    },
    calls(method) {
      return state.seen.filter((entry) => entry.body.method === method)
    },
    headersOf(method) {
      return state.seen
        .filter((entry) => entry.body.method === method)
        .map((entry) => entry.headers)
    },
    setTools(tools) {
      state.tools = tools
    },
    setReply(reply) {
      state.reply = reply
    },
    setToken(token, header) {
      state.token = token
      state.header = header
    },
    setForbidden(forbidden, scope) {
      state.forbidden = forbidden
      state.forbiddenScope = scope
    },
    setOAuth(next) {
      state.oauth = next === undefined ? undefined : { ...state.oauth, ...next }
    },
    setProtocolVersion(version) {
      state.protocolVersion = version
    },
    setResult(name, result) {
      state.results.set(name, result)
    },
    listChanged() {
      state.notify = true
    },
    expire() {
      state.sessions.clear()
    },
    async listen(port = 0, host = "127.0.0.1") {
      await new Promise((resolve) => server.listen(port, host, resolve))
      const address = server.address()
      origin = `http://${host}:${address.port}`
      return origin
    },
    async close() {
      if (state.closed) return
      state.closed = true
      await new Promise((resolve) => server.close(resolve))
    },
  }
}

const textResult = (text) => ({ content: [{ type: "text", text }], isError: false })

export function createStdioMcp(options = {}) {
  const state = { tools: options.tools ?? DEFAULT_TOOLS, results: new Map() }
  const replyFor = (message) => {
    switch (message.method) {
      case "initialize":
        return {
          protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: "fake-mcp", version: "1" },
        }
      case "ping":
        return {}
      case "tools/list":
        return { tools: state.tools }
      case "tools/call": {
        const handler = state.results.get(message.params?.name)
        if (handler !== undefined) {
          return typeof handler === "function" ? handler(message.params?.arguments ?? {}) : handler
        }
        return textResult(`called ${message.params?.name}`)
      }
      default:
        return undefined
    }
  }
  return {
    reply(message) {
      if (message.id === undefined) return undefined
      const reply = replyFor(message)
      return reply === undefined
        ? {
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32601, message: `${message.method} is not supported` },
          }
        : { jsonrpc: "2.0", id: message.id, result: reply }
    },
    setTools(tools) {
      state.tools = tools
    },
    setResult(name, result) {
      state.results.set(name, result)
    },
  }
}

export const nextRequestId = () => ++requestCounter
