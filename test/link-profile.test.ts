import { isAbsolute, join } from "node:path"
import { describe, expect, it } from "vitest"
import { checkoutRoot, linkSpecs, pluginAddArgv } from "../scripts/link-profile.mjs"

const root = checkoutRoot(import.meta.url)

describe("checkoutRoot", () => {
  it("gives the directory above scripts", () => {
    expect(checkoutRoot("file:///work/dsh-bots/scripts/link-profile.mjs")).toBe("/work/dsh-bots")
  })
})

describe("linkSpecs", () => {
  it("links bot-core, then dsh-bots, then the checkout root", () => {
    expect(linkSpecs(root)).toEqual([
      `link:${join(root, "packages", "dsh-bot-core")}`,
      `link:${join(root, "packages", "dsh-bots")}`,
      `link:${root}`,
    ])
  })

  it("uses absolute paths", () => {
    for (const spec of linkSpecs(root)) expect(isAbsolute(spec.slice("link:".length))).toBe(true)
  })
})

describe("pluginAddArgv", () => {
  it("adds every link to the profile", () => {
    expect(pluginAddArgv("web", root)).toEqual([
      "plugin",
      "--profile",
      "web",
      "add",
      `link:${join(root, "packages", "dsh-bot-core")}`,
      `link:${join(root, "packages", "dsh-bots")}`,
      `link:${root}`,
    ])
  })

  it.each(["", "a/b", "a\\b", ".", "..", "node_modules"])(
    "refuses the profile name %j",
    (profile) => {
      expect(() => pluginAddArgv(profile, root)).toThrow("invalid profile name")
    },
  )
})
