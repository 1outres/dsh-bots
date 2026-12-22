import { readFileSync } from "node:fs"
import { join } from "node:path"
import semver from "semver"
import { describe, expect, it } from "vitest"
import { readReleaseEnv } from "../scripts/release/release-env.mjs"

const root = join(import.meta.dirname, "..")
const manifest = (name: string) =>
  JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8")) as {
    version: string
    engines: { dsh: string }
    dependencies: Record<string, string>
  }
const readme = () => readFileSync(join(root, "README.md"), "utf8")
const contributing = () => readFileSync(join(root, "CONTRIBUTING.md"), "utf8")

describe("infra/release.env", () => {
  it("names the bundle's version", () => {
    expect(readReleaseEnv(root).DSH_BOTS_VERSION).toBe(manifest("dsh-bots").version)
  })

  it("builds the base image with the dsh-ssh version the bundle depends on", () => {
    const env = readReleaseEnv(root)
    expect(env.DSH_VERSION).toBe(manifest("dsh-bots").dependencies["@deepseek-ai/dsh-ssh"])
  })

  it("builds the base image with a DSH version inside the bundle's engines.dsh", () => {
    const env = readReleaseEnv(root)
    const range = manifest("dsh-bots").engines.dsh
    expect(semver.satisfies(env.DSH_VERSION, range, { includePrerelease: true })).toBe(true)
  })

  it("names a base image tag and manifest hash together or neither", () => {
    const env = readReleaseEnv(root)
    expect(env.IMAGE_TAG === "").toBe(env.IMAGE_MANIFEST_SHA256 === "")
    if (env.IMAGE_MANIFEST_SHA256 !== "")
      expect(env.IMAGE_MANIFEST_SHA256).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe("README", () => {
  it("names the plugin version and the DSH versions this tree supports", () => {
    const env = readReleaseEnv(root)
    expect(readme()).toContain(`@loutres/dsh-bots@${env.DSH_BOTS_VERSION}`)
    expect(readme()).toContain(`DeepSeek Harness \`${manifest("dsh-bots").engines.dsh}\``)
  })
})

describe("CONTRIBUTING", () => {
  it("names the DSH versions this tree supports", () => {
    expect(contributing()).toContain(`DeepSeek Harness \`${manifest("dsh-bots").engines.dsh}\``)
  })
})
