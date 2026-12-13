import { describe, expect, it } from "vitest"
import { serverArgv } from "../../src/connector-browser/host/mcp/server"

describe("the server's command line", () => {
  it("attaches to the desktop's Chrome and links files by absolute paths the bot can read", () => {
    expect(
      serverArgv({ uid: 1001, name: "bot", home: "/home/bot" }, ["--caps", "vision,pdf"]),
    ).toEqual([
      "node",
      "/opt/dsh-browser/mcp/node_modules/@playwright/mcp/cli.js",
      "--caps",
      "vision,pdf",
      "--cdp-endpoint",
      "http://127.0.0.1:9222",
      "--codegen",
      "none",
      "--file-paths",
      "absolute",
      "--output-dir",
      "/home/bot/.cache/dsh-browser/output",
      "--output-max-size",
      String(256 << 20),
    ])
  })
})
