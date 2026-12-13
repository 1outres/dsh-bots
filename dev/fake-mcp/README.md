# dsh-fake-mcp

A fake MCP server for the tests of `@loutres/dsh-bots/connector-mcp` and verification DSHs. It speaks Streamable HTTP on one path (`/mcp` by default) and answers with JSON or SSE, keeps session ids and can drop them, sends `notifications/tools/list_changed`, and answers 401 or 403.

```js
const fake = createFakeMcp({ reply: "sse", token: "secret" })
await fake.listen(0)
fake.setTools([{ name: "echo", description: "Say it back", inputSchema: { type: "object" } }])
fake.listChanged()
```

`node dev/fake-mcp/cli.js --port 3400 [--token secret]` runs it by hand and prints its URL.
`node dev/fake-mcp/cli.js --stdio` runs the same tools over stdio (JSON-RPC lines on stdin and stdout), for a bot's VM or a local check. It is never built, published or bundled.
