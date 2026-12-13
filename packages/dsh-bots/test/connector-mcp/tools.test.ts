import type { McpPinnedTool, McpUsableTool } from "@loutres/dsh-bot-core"
import type { McpTool } from "@loutres/dsh-bot-core/mcp"
import { describe, expect, it } from "vitest"
import {
  planTools,
  toolDifferences,
  toolNameOf,
  toolsMatch,
} from "../../src/connector-mcp/host/tools"

const tool = (name: string, change: Partial<McpTool> = {}): McpTool => ({
  name,
  description: `The ${name} tool`,
  inputSchema: { type: "object", properties: {} },
  ...change,
})

const pinned = (name: string, change: Partial<McpUsableTool> = {}): McpUsableTool => ({
  mcpName: name,
  name,
  description: `The ${name} tool`,
  inputSchema: { type: "object", properties: {} },
  permission: "ask",
  ...change,
})

describe("the names of the tools", () => {
  it("lower-cases and replaces every other character, and adds t_ before a first digit", () => {
    expect(toolNameOf("Echo")).toBe("echo")
    expect(toolNameOf("write-note")).toBe("write_note")
    expect(toolNameOf("a b.c/d")).toBe("a_b_c_d")
    expect(toolNameOf("1st")).toBe("t_1st")
    expect(toolNameOf("_hidden")).toBe("t__hidden")
  })

  it("plans the pins of a server", () => {
    const planned = planTools(
      "notes",
      [tool("echo"), tool("write-note", { annotations: { readOnlyHint: true } })],
      [],
    )
    expect(planned).toEqual([
      {
        mcpName: "echo",
        name: "echo",
        description: "The echo tool",
        inputSchema: { type: "object", properties: {} },
        permission: "ask",
      },
      {
        mcpName: "write-note",
        name: "write_note",
        description: 'The write-note tool (MCP tool "write-note")',
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        permission: "allow",
      },
    ])
  })

  it("keeps the permission a tool had by its server name", () => {
    const planned = planTools(
      "notes",
      [tool("echo"), tool("new")],
      [pinned("echo", { permission: "disallow" }), pinned("gone", { permission: "allow" })],
    )
    expect(planned.find((entry) => entry.mcpName === "echo")?.permission).toBe("disallow")
    expect(planned.find((entry) => entry.mcpName === "new")?.permission).toBe("ask")
  })

  it("marks a tool unusable when two become one name, when it is too long, when bot-core uses the name and when the schema cannot be converted", () => {
    const planned = planTools(
      "notes",
      [
        tool("a-b"),
        tool("a.b"),
        tool("x".repeat(60)),
        tool("accounts"),
        tool("odd", {
          inputSchema: { type: "object", properties: { a: { type: "object", unknown: 1 } } },
        }),
      ],
      [],
    )
    expect(planned[0]).toMatchObject({ unusable: expect.stringMatching(/More than one/) })
    expect(planned[1]).toMatchObject({ unusable: expect.stringMatching(/More than one/) })
    expect(planned[0]?.name).toBeUndefined()
    expect(planned[1]?.name).toBeUndefined()
    expect(planned[2]).toMatchObject({ unusable: expect.stringMatching(/longer than 64/) })
    expect(planned[3]).toMatchObject({ unusable: expect.stringMatching(/bot-core adds itself/) })
    expect(planned[4]).toMatchObject({
      unusable: expect.stringMatching(/cannot be converted: odd\.properties\.a\.unknown/),
    })
    for (const entry of planned) expect(entry.permission).toBeUndefined()
  })

  it("marks only the tool unusable when the conversion cannot express its schema", () => {
    const planned = planTools(
      "notes",
      [
        tool("echo"),
        tool("odd", { inputSchema: { type: "object", required: ["missing"] } }),
        tool("cards", {
          inputSchema: {
            type: "object",
            properties: {
              card_ids: { type: ["null", "array"], items: { type: "string" } },
            },
          },
        }),
      ],
      [],
    )
    expect(planned[0]).toMatchObject({ name: "echo", permission: "ask" })
    expect(planned[1]?.name).toBeUndefined()
    expect(planned[1]).toMatchObject({
      unusable: expect.stringMatching(/cannot be converted: .*required names "missing"/),
    })
    expect(planned[2]).toMatchObject({ name: "cards", permission: "ask" })
  })

  it("compares a pinned list with what the server answers now", () => {
    const before = [
      pinned("Echo", { description: 'The echo tool (MCP tool "Echo")', name: "echo" }),
    ]
    expect(toolsMatch("notes", before, [tool("Echo", { description: "The echo tool" })])).toBe(true)
    expect(toolsMatch("notes", before, [tool("Echo", { description: "Another" })])).toBe(false)
    expect(toolsMatch("notes", before, [tool("Other")])).toBe(false)
    expect(
      toolsMatch(
        "notes",
        [pinned("echo")],
        [tool("echo", { annotations: { readOnlyHint: true } })],
      ),
    ).toBe(false)
  })

  it("keeps a server usable when its list still holds a tool that cannot be used", () => {
    const broken = tool("broken", {
      inputSchema: { type: "object", properties: { a: { type: "object", unknown: 1 } } },
    })
    const before: readonly McpPinnedTool[] = [pinned("echo"), ...planTools("notes", [broken], [])]
    expect(before[1]?.name).toBeUndefined()
    expect(toolsMatch("notes", before, [tool("echo"), broken])).toBe(true)
    expect(toolsMatch("notes", before, [tool("echo"), tool("broken")])).toBe(false)
  })

  it("marks a server changed when a tool it used can no longer be used", () => {
    const before = [pinned("odd"), pinned("echo")]
    const odd = tool("odd", {
      inputSchema: { type: "object", properties: { a: { type: "object", unknown: 1 } } },
    })
    expect(toolsMatch("notes", before, [odd, tool("echo")])).toBe(false)
  })

  it("names the differences between two lists", () => {
    const before = [pinned("a"), pinned("b"), pinned("c")]
    const after = [pinned("a"), pinned("b", { description: "Changed" }), pinned("d")]
    expect(toolDifferences(before, after)).toEqual([
      { kind: "changed", mcpName: "b" },
      { kind: "removed", mcpName: "c" },
      { kind: "added", mcpName: "d" },
    ])
  })
})
