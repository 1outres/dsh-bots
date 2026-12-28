import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import {
  copyLegacyConnectorDisabled,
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
    expect(LEGACY_ROW_NAMES.has("@loutres/dsh-bot-connector-mcp")).toBe(false)
    expect(LEGACY_ROW_NAMES.has("@1outres/dsh-bot-connector-google")).toBe(false)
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

describe("the disabled marks of the old connector rows", () => {
  it("turns off every new row that takes the place of an old connector row", () => {
    const text = `- id: bot-connector-google
  disabled: true
- id: bot-connector-proton
  disabled: true
- id: bot-connector-mcp
  disabled: true
`
    const { text: after, copied } = copyLegacyConnectorDisabled(text)
    expect(copied).toEqual([
      {
        from: "bot-connector-google",
        to: ["connector-google", "connector-gmail", "connector-gcal", "connector-gdrive"],
      },
      { from: "bot-connector-proton", to: ["connector-proton-provider", "connector-proton"] },
      { from: "bot-connector-mcp", to: [] },
    ])
    const parsed = parse(after) as { id: string; disabled?: boolean }[]
    expect(parsed).toEqual([
      { id: "bot-connector-google" },
      { id: "bot-connector-proton" },
      { id: "bot-connector-mcp" },
      { id: "connector-google", disabled: true },
      { id: "connector-gmail", disabled: true },
      { id: "connector-gcal", disabled: true },
      { id: "connector-gdrive", disabled: true },
      { id: "connector-proton-provider", disabled: true },
      { id: "connector-proton", disabled: true },
    ])
    expect(copyLegacyConnectorDisabled(after)).toEqual({ text: after, copied: [] })
  })

  it("finds the old connector names in an older package scope too", () => {
    const text = `- id: my-google
  name: "@1outres/dsh-bot-connector-google"
  disabled: true
- id: my-outline
  name: "@loutres/dsh-bots/connector-outline"
  disabled: true
`
    const { text: after, copied } = copyLegacyConnectorDisabled(text)
    expect(copied).toEqual([
      {
        from: "bot-connector-google",
        to: ["connector-google", "connector-gmail", "connector-gcal", "connector-gdrive"],
      },
      { from: "bot-connector-outline", to: ["connector-outline-provider", "connector-outline"] },
    ])
    expect(parse(after)).toEqual([
      { id: "my-google", name: "@1outres/dsh-bot-connector-google" },
      { id: "my-outline", name: "@loutres/dsh-bots/connector-outline" },
      { id: "connector-google", disabled: true },
      { id: "connector-gmail", disabled: true },
      { id: "connector-gcal", disabled: true },
      { id: "connector-gdrive", disabled: true },
      { id: "connector-outline-provider", disabled: true },
      { id: "connector-outline", disabled: true },
    ])
  })

  it("sets the disabled mark on an existing new row instead of adding another row", () => {
    const text = `- id: connector-proton
  config:
    bridge: 1
- id: bot-connector-proton
  disabled: true
`
    const { text: after } = copyLegacyConnectorDisabled(text)
    expect(parse(after)).toEqual([
      { id: "connector-proton", config: { bridge: 1 }, disabled: true },
      { id: "bot-connector-proton" },
      { id: "connector-proton-provider", disabled: true },
    ])
  })

  it("does nothing for old rows that were not disabled or for other rows", () => {
    const text = `- id: bot-connector-proton
  config:
    bridge: 1
- id: connector-google
  disabled: true
`
    expect(copyLegacyConnectorDisabled(text)).toEqual({ text, copied: [] })
  })
})
