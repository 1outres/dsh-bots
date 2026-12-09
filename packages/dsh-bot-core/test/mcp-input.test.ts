import { describe, expect, it } from "vitest"
import {
  mcpAuthIssue,
  mcpIdIssue,
  mcpNameIssue,
  mcpStdioIssues,
  mcpTransportIssue,
  mcpUrlIssue,
} from "../src/shared/mcp-input"
import type { McpServerTransport } from "../src/shared/mcp-servers"

type Stdio = Extract<McpServerTransport, { kind: "stdio" }>

const stdio = (change: Partial<Stdio> = {}): Stdio => ({
  kind: "stdio",
  command: "node",
  args: [],
  env: {},
  accountEnv: [],
  ...change,
})

describe("the id and the name", () => {
  it("names the first problem of an id", () => {
    expect(mcpIdIssue("")).toEqual({ kind: "id-empty" })
    expect(mcpIdIssue("Bad-Id")).toEqual({ kind: "id-format" })
    expect(mcpIdIssue("redmine")).toEqual({ kind: "id-reserved" })
    expect(mcpIdIssue("notes")).toBeUndefined()
  })

  it("names the first problem of a name that is already trimmed", () => {
    expect(mcpNameIssue("")).toEqual({ kind: "name-empty" })
    expect(mcpNameIssue("a".repeat(65))).toEqual({ kind: "name-long" })
    expect(mcpNameIssue("two\nlines")).toEqual({ kind: "name-line" })
    expect(mcpNameIssue("Notes")).toBeUndefined()
  })
})

describe("the URL", () => {
  it("accepts one web address and refuses what a Host cannot use", () => {
    expect(mcpUrlIssue("")).toEqual({ kind: "url-empty" })
    expect(mcpUrlIssue(`https://x.example/${"a".repeat(2048)}`)).toEqual({ kind: "url-long" })
    expect(mcpUrlIssue("not a url")).toEqual({ kind: "url-invalid" })
    expect(mcpUrlIssue("ftp://x.example")).toEqual({ kind: "url-invalid" })
    expect(mcpUrlIssue("https://a:b@x.example/mcp")).toEqual({ kind: "url-credentials" })
    expect(mcpUrlIssue("https://x.example/mcp#a")).toEqual({ kind: "url-fragment" })
    expect(mcpUrlIssue("https://x.example/mcp")).toBeUndefined()
  })
})

describe("a stdio transport", () => {
  it("has no problem when every part is in range", () => {
    expect(mcpStdioIssues(stdio({ env: { A: "1" }, accountEnv: ["TOKEN"], cwd: "/srv" }))).toEqual(
      {},
    )
  })

  it("names the problem of each field", () => {
    expect(mcpStdioIssues(stdio({ command: "" })).command).toEqual({ kind: "command-empty" })
    expect(mcpStdioIssues(stdio({ command: "a".repeat(1025) })).command).toEqual({
      kind: "command-long",
    })
    expect(mcpStdioIssues(stdio({ command: "a\nb" })).command).toEqual({ kind: "command-line" })
    expect(mcpStdioIssues(stdio({ args: ["a\0"] })).args).toEqual({ kind: "args-nul" })
    expect(mcpStdioIssues(stdio({ args: Array.from({ length: 257 }, () => "a") })).args).toEqual({
      kind: "args-many",
    })
    expect(mcpStdioIssues(stdio({ args: ["a".repeat(8193)] })).args).toEqual({ kind: "arg-long" })
    expect(
      mcpStdioIssues(stdio({ args: Array.from({ length: 9 }, () => "a".repeat(8000)) })).args,
    ).toEqual({ kind: "args-long" })
    expect(mcpStdioIssues(stdio({ cwd: "" })).cwd).toEqual({ kind: "cwd-empty" })
    expect(mcpStdioIssues(stdio({ cwd: "a".repeat(4097) })).cwd).toEqual({ kind: "cwd-long" })
    expect(mcpStdioIssues(stdio({ cwd: "a\nb" })).cwd).toEqual({ kind: "cwd-line" })
    expect(mcpStdioIssues(stdio({ env: { "1A": "x" } })).env).toEqual({
      kind: "env-name",
      name: "1A",
    })
    expect(mcpStdioIssues(stdio({ env: { A: "x\0" } })).env).toEqual({
      kind: "env-nul",
      name: "A",
    })
    expect(mcpStdioIssues(stdio({ env: { A: "x".repeat(8193) } })).env).toEqual({
      kind: "env-value-long",
      name: "A",
    })
    expect(
      mcpStdioIssues(
        stdio({ env: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`A${i}`, "x"])) }),
      ).env,
    ).toEqual({ kind: "env-many" })
    expect(mcpStdioIssues(stdio({ accountEnv: ["1A"] })).accountEnv).toEqual({
      kind: "account-env-name",
      name: "1A",
    })
    expect(mcpStdioIssues(stdio({ accountEnv: ["A", "A"] })).accountEnv).toEqual({
      kind: "account-env-duplicate",
      name: "A",
    })
    expect(mcpStdioIssues(stdio({ env: { A: "1" }, accountEnv: ["A"] })).accountEnv).toEqual({
      kind: "account-env-in-env",
      name: "A",
    })
    expect(
      mcpStdioIssues(stdio({ accountEnv: Array.from({ length: 33 }, (_, i) => `A${i}`) }))
        .accountEnv,
    ).toEqual({ kind: "account-env-many" })
    expect(mcpStdioIssues(stdio({ setup: "a\0" })).setup).toEqual({ kind: "setup-nul" })
    expect(mcpStdioIssues(stdio({ setup: "a".repeat(64 * 1024 + 1) })).setup).toEqual({
      kind: "setup-long",
    })
  })

  it("gives the transport the problem of its first field", () => {
    expect(mcpTransportIssue(stdio({ command: "", args: ["a\0"] }))).toEqual({
      kind: "command-empty",
    })
    expect(mcpTransportIssue(stdio({ args: ["a\0"] }))).toEqual({ kind: "args-nul" })
    expect(mcpTransportIssue({ kind: "http", url: "" })).toEqual({ kind: "url-empty" })
    expect(mcpTransportIssue(stdio())).toBeUndefined()
  })
})

describe("the auth", () => {
  it("refuses a header another part sets, or one that is not a header name", () => {
    const header = (name: string) =>
      mcpAuthIssue({ kind: "header", header: { kind: "header", name } })
    expect(header("")).toEqual({ kind: "header-name-empty" })
    expect(header("not a header")).toEqual({ kind: "header-name-invalid" })
    for (const name of ["cookie", "HOST", "Content-Type"]) {
      expect(header(name)).toEqual({ kind: "header-name-reserved" })
    }
    expect(header("X-Token")).toBeUndefined()
    expect(mcpAuthIssue({ kind: "header", header: { kind: "bearer" } })).toBeUndefined()
  })

  it("checks the scopes", () => {
    const scopes = (list: string[]) => mcpAuthIssue({ kind: "oauth", scopes: list })
    expect(scopes(["read", "write"])).toBeUndefined()
    expect(scopes(["two words"])).toEqual({ kind: "scope-format", name: "two words" })
    expect(scopes([""])).toEqual({ kind: "scope-format", name: "" })
    expect(scopes(["a".repeat(257)])).toEqual({ kind: "scope-long" })
    expect(scopes(["read", "read"])).toEqual({ kind: "scope-duplicate", name: "read" })
    expect(scopes(Array.from({ length: 33 }, (_, i) => `s${i}`))).toEqual({ kind: "scopes-many" })
    expect(mcpAuthIssue({ kind: "none" })).toBeUndefined()
  })
})
