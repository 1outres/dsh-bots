import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import {
  findLegacyRows,
  LEGACY_ROW_NAMES,
  renameLegacyRows,
} from "../../src/ui/profile/legacy-rows"

const PATCH_041 = `# My bots profile
- id: bot-vm
  # the VM host of my lab
  name: "@1outres/dsh-bot-vm"
  config:
    instancePrefix: lab-bot-
    rootDiskGiB: 24
- id: bot-discord
  name: "@1outres/dsh-bot-discord"
  disabled: true
- id: some-other
  name: "@deepseek-ai/dsh-web"
  config:
    name: "@1outres/dsh-bot-vm"
- id: bot-core
  name: '@1outres/dsh-bot-core'
  config:
    retryMs: !!js "1000 * 5"
- insert:
    - id: my-group
      name: group
      group: true
      config:
        - id: bot-web
          name: "@1outres/dsh-bot-web"
# end of my rows
`

describe("rows of an older dsh-bots in the profile patch", () => {
  it("names every row of 0.4.x and 0.5.x by its row of now, and nothing else", () => {
    expect(LEGACY_ROW_NAMES.get("@1outres/dsh-bot-vm")).toBe("@loutres/dsh-bots/vm")
    expect(LEGACY_ROW_NAMES.get("@loutres/dsh-bot-vm")).toBe("@loutres/dsh-bots/vm")
    expect(LEGACY_ROW_NAMES.get("@loutres/dsh-bot-connector-mcp")).toBe(
      "@loutres/dsh-bots/connector-mcp",
    )
    expect(LEGACY_ROW_NAMES.get("@1outres/dsh-bot-core")).toBe("@loutres/dsh-bot-core")
    expect(LEGACY_ROW_NAMES.get("@1outres/dsh-bots")).toBe("@loutres/dsh-bots")
    expect(LEGACY_ROW_NAMES.has("@loutres/dsh-bot-core")).toBe(false)
    expect(LEGACY_ROW_NAMES.has("@loutres/dsh-bots/vm")).toBe(false)
    for (const to of LEGACY_ROW_NAMES.values()) expect(LEGACY_ROW_NAMES.has(to)).toBe(false)
  })

  it("renames a 0.4.1 patch's rows and keeps their ids, settings, disabled marks and comments", () => {
    const { text, rows } = renameLegacyRows(PATCH_041)
    expect(rows.map((row) => [row.id, row.from, row.to])).toEqual([
      ["bot-vm", "@1outres/dsh-bot-vm", "@loutres/dsh-bots/vm"],
      ["bot-discord", "@1outres/dsh-bot-discord", "@loutres/dsh-bots/discord"],
      ["bot-core", "@1outres/dsh-bot-core", "@loutres/dsh-bot-core"],
      ["bot-web", "@1outres/dsh-bot-web", "@loutres/dsh-bots/web"],
    ])
    expect(text).toContain("# My bots profile")
    expect(text).toContain("# the VM host of my lab")
    expect(text).toContain("# end of my rows")
    expect(text).toContain('retryMs: !!js "1000 * 5"')
    const before = parse(PATCH_041, {
      customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (v: string) => v }],
    })
    const after = parse(text, {
      customTags: [{ tag: "tag:yaml.org,2002:js", resolve: (v: string) => v }],
    })
    expect(after[0]).toEqual({ ...before[0], name: "@loutres/dsh-bots/vm" })
    expect(after[1]).toEqual({
      id: "bot-discord",
      name: "@loutres/dsh-bots/discord",
      disabled: true,
    })
    expect(after[2]).toEqual(before[2])
    expect(after[3]).toEqual({ ...before[3], name: "@loutres/dsh-bot-core" })
    expect(after[4].insert[0].config[0]).toEqual({ id: "bot-web", name: "@loutres/dsh-bots/web" })
    expect(renameLegacyRows(text)).toEqual({ text, rows: [] })
  })

  it("leaves a patch without old rows as it is, byte for byte", () => {
    const text = `- id: bot-vm\n  name: '@loutres/dsh-bots/vm'\n  config: {rootDiskGiB: 24}\n`
    expect(renameLegacyRows(text)).toEqual({ text, rows: [] })
    expect(renameLegacyRows("")).toEqual({ text: "", rows: [] })
  })

  it("reads the settings of old rows without changing the patch", () => {
    expect(findLegacyRows(PATCH_041)[0]).toEqual({
      id: "bot-vm",
      from: "@1outres/dsh-bot-vm",
      to: "@loutres/dsh-bots/vm",
      config: { instancePrefix: "lab-bot-", rootDiskGiB: 24 },
    })
  })

  it("refuses a patch it cannot read", () => {
    expect(() => renameLegacyRows("- id: [")).toThrow()
    expect(() => renameLegacyRows("id: bot-vm\n")).toThrow("not a YAML sequence")
  })
})
