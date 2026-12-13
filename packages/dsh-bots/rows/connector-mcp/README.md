# @loutres/dsh-bots/connector-mcp

A row of `@loutres/dsh-bots` (row id `bot-connector-mcp`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-mcp/`, `test/` means `test/connector-mcp/`, and the files it ships (`vm/`, `proto/`, `locale/`, `icon.svg`) are in `rows/connector-mcp/`.

Any MCP server as a connector of DeepSeek Harness: the owner adds a server in dsh-bots settings, loads its tools and pins them with a permission each, and the bots and Workspaces use them like any other connector. The design: [docs/specs/bot-connector-mcp.md](../../docs/specs/bot-connector-mcp.md).

- **Servers.** One definition per server on the Host (storage domain `dsh_bot_mcp`). A draft registers only its account provider; loading the tools and saving their permissions makes it active and registers the connector. A server whose tools changed keeps its connector but refuses every call until the owner accepts the new list.
- **Accounts.** A credential provider per server (`mcp-<id with _ as ->`), named by the owner: one token, sent as the authorization bearer or as a header the definition names. bot-core keeps the token; this package never sees it. Nothing is sent to the model.
- **Tools.** The server's tool names become `<id>_<name>`; a schema this package cannot convert, a duplicate name, a name of 64 characters or more and a name bot-core uses itself make a tool unusable, with the reason shown in the settings. Results keep text, images, links and embedded resources; audio and blobs are named but not passed on. `structuredContent` becomes the tool's data, `isError` a tool error.
- **Sessions.** One Streamable HTTP session per bot or Workspace and account, closed after 10 minutes unused, initialized again once when the server forgot it. A call waits at most 120 seconds.

Only Streamable HTTP with no auth or a header is supported so far; stdio and OAuth follow.
