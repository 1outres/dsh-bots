import type { BotConnectorImage, BotConnectorRun } from "@loutres/dsh-bot-core"
import type { McpCallResult } from "@loutres/dsh-bot-core/mcp"
import { describe, expect, it } from "vitest"
import { base64BytesLength, mcpResult } from "../../src/connector-mcp/host/results"

const image: BotConnectorImage = {
  id: "img-1",
  width: 10,
  height: 10,
  source: { width: 10, height: 10 },
}

const caller = (admission: "ok" | "refused" = "ok"): BotConnectorRun => ({
  subject: { kind: "bot", id: "b1", name: "Bot" },
  settings: {},
  files: { workspace: "/w", readFile: async () => new Uint8Array() },
  signal: new AbortController().signal,
  trigger: { kind: "call" },
  caller: {
    sessionId: "s1",
    images: {
      admit: async () =>
        admission === "ok"
          ? { ok: true, image }
          : { ok: false, reason: "this model cannot take images" },
    },
  },
})

const result = (change: Partial<McpCallResult>): McpCallResult => ({
  content: [],
  isError: false,
  ...change,
})

describe("the result of an MCP tool", () => {
  it("joins the text and keeps an admitted image", async () => {
    const answer = await mcpResult(
      result({
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
      }),
      caller(),
    )
    expect(answer).toEqual({ text: "a\n\nb" })
    const withImage = await mcpResult(
      result({
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from("png").toString("base64") },
        ],
      }),
      caller(),
    )
    expect(withImage.images).toEqual([image])
    expect(withImage.text).toBeUndefined()
  })

  it("says why an image was not passed to the model", async () => {
    const refused = await mcpResult(
      result({
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from("png").toString("base64") },
        ],
      }),
      caller("refused"),
    )
    expect(refused.text).toBe(
      "The image (image/png) was not passed to the model: this model cannot take images",
    )
    const approved: BotConnectorRun = {
      subject: { kind: "bot", id: "b1", name: "Bot" },
      settings: {},
      files: { workspace: "/w", readFile: async () => new Uint8Array() },
      signal: new AbortController().signal,
      trigger: { kind: "approval", actionId: "a1", approvedAt: 1 },
    }
    const after = await mcpResult(
      result({
        content: [
          { type: "image", mimeType: "image/png", data: Buffer.from("png").toString("base64") },
        ],
      }),
      approved,
    )
    expect(after.text).toMatch(/an approved action's result has no model/)
  })

  it("names the audio, the link and the embedded resource without passing them on", async () => {
    const answer = await mcpResult(
      result({
        content: [
          { type: "audio", mimeType: "audio/wav", data: Buffer.from("abcd").toString("base64") },
          {
            type: "resource_link",
            uri: "file:///a.txt",
            name: "a.txt",
            description: "A file",
          },
          { type: "resource", resource: { kind: "text", uri: "file:///b.txt", text: "the body" } },
          {
            type: "resource",
            resource: {
              kind: "blob",
              uri: "file:///c.bin",
              mimeType: "application/pdf",
              blob: "AAAA",
            },
          },
        ],
      }),
      caller(),
    )
    expect(answer.text).toBe(
      [
        "Audio (audio/wav, 4 bytes) was not passed on",
        "a.txt: file:///a.txt\nA file",
        "the body",
        "application/pdf (3 bytes) was not passed on",
      ].join("\n\n"),
    )
  })

  it("keeps the structured content as data and refuses one that is not JSON", async () => {
    const answer = await mcpResult(
      result({ content: [], structuredContent: { total: 1, rows: ["a"] } }),
      caller(),
    )
    expect(answer).toEqual({ data: { total: 1, rows: ["a"] } })
    await expect(
      mcpResult(result({ content: [], structuredContent: { no: undefined } as never }), caller()),
    ).rejects.toThrow(/not JSON/)
  })

  it("turns isError into a tool error with the text the server gave", async () => {
    await expect(
      mcpResult(
        result({ content: [{ type: "text", text: "it failed" }], isError: true }),
        caller(),
      ),
    ).rejects.toThrow("it failed")
    await expect(mcpResult(result({ isError: true }), caller())).rejects.toThrow(
      "The MCP server reported an error",
    )
  })

  it("counts the bytes of base64 data without making a copy of it", () => {
    expect(["YQ==", "YWI=", "YWJj", "YWJjZA=="].map(base64BytesLength)).toEqual([1, 2, 3, 4])
    expect(() => base64BytesLength("not base64!")).toThrow(/not base64/)
    expect(() => base64BytesLength("YWJ")).toThrow(/not base64/)
  })

  it("refuses data that is not base64", async () => {
    await expect(
      mcpResult(
        result({ content: [{ type: "image", mimeType: "image/png", data: "not base64!" }] }),
        caller(),
      ),
    ).rejects.toThrow(/not base64/)
  })
})
