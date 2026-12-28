import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  linkPathOf,
  PNPMFILE,
  platformDirectoryOf,
  platformLinkArguments,
  platformRootCandidates,
} from "../scripts/link-platform.mjs"

const root = "/work/dsh-bots"
const platform = "/work/dsh-connectors"

describe("platformRootCandidates", () => {
  it("checks the checkout beside this repository and the sibling of the main checkout", () => {
    expect(platformRootCandidates(root)).toEqual([platform, "/dsh-connectors"])
    expect(platformRootCandidates("/work/dsh-bots/.worktrees/cp-b0")).toEqual([
      "/work/dsh-bots/.worktrees/dsh-connectors",
      "/work/dsh-connectors",
    ])
  })
})

describe("platformDirectoryOf", () => {
  it("names the package directories of the base platform and the default connectors", () => {
    expect(platformDirectoryOf(platform, "@loutres/dsh-connectors")).toBe(
      join(platform, "packages", "dsh-connectors"),
    )
    expect(platformDirectoryOf(platform, "@loutres/dsh-connectors-default")).toBe(
      join(platform, "packages", "dsh-connectors-default"),
    )
  })
})

describe("platformLinkArguments", () => {
  it("links the base platform, then the default connectors", () => {
    expect(platformLinkArguments(platform)).toEqual([
      join(platform, "packages", "dsh-connectors"),
      join(platform, "packages", "dsh-connectors-default"),
    ])
  })
})

describe("linkPathOf", () => {
  it("is the package's node_modules entry for the platform package", () => {
    expect(linkPathOf(root, "dsh-bots", "@loutres/dsh-connectors")).toBe(
      join(root, "packages", "dsh-bots", "node_modules", "@loutres", "dsh-connectors"),
    )
  })
})

describe("PNPMFILE", () => {
  it("turns off the install check that runs before scripts", () => {
    expect(PNPMFILE).toContain("verifyDepsBeforeRun: false")
    expect(PNPMFILE.endsWith("\n")).toBe(true)
  })
})
