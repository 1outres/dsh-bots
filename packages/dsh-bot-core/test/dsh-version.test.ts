import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import semver from "semver"
import { describe, expect, it } from "vitest"
import { UPSTREAM_DSH_VERSION } from "../src/client/upstream"

interface Manifest {
  readonly name: string
  readonly engines?: Readonly<Record<string, string>>
  readonly dependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
}

const root = fileURLToPath(new URL("../../..", import.meta.url))
const read = (directory: string) =>
  JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as Manifest
const inside = (parent: string) =>
  readdirSync(join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, parent, entry.name))
    .filter((directory) => existsSync(join(directory, "package.json")))

const packages = inside("packages").map(read)
const devBundles = inside("dev")
  .map(read)
  .filter((manifest) => manifest.engines !== undefined)
const DEPENDENCY_FIELDS = ["dependencies", "peerDependencies", "devDependencies"] as const

const bundle = packages.find((manifest) => manifest.name === "@loutres/dsh-bots")

describe("the DSH versions the packages support (engines.dsh)", () => {
  it("are one range in every package and dev bundle", () => {
    const range = bundle?.engines?.dsh
    expect(range).toBeDefined()
    expect([...packages, ...devBundles].map((m) => [m.name, m.engines?.dsh])).toEqual(
      [...packages, ...devBundles].map((m) => [m.name, range]),
    )
  })

  it("are a valid range that DSH reads", () => {
    expect(semver.validRange(bundle?.engines?.dsh ?? "")).not.toBeNull()
  })

  it.each([
    "0.3.0-rc.1",
    "0.3.0",
    "0.3.9",
    "0.4.0-alpha.1",
    "0.4.0-rc.1",
    "0.4.0-rc.2",
    "0.4.0",
    "0.4.9",
  ])("hold DSH %s", (version) => {
    expect(semver.satisfies(version, bundle?.engines?.dsh ?? "", { includePrerelease: true })).toBe(
      true,
    )
  })

  it.each(["0.5.0-0", "0.5.0-alpha.1", "0.5.0-rc.1", "0.5.0"])(
    "leave out DSH %s, which DSH would match with prereleases included",
    (version) => {
      expect(
        semver.satisfies(version, bundle?.engines?.dsh ?? "", { includePrerelease: true }),
      ).toBe(false)
    },
  )
})

describe("the DSH version bot-core was verified against (UPSTREAM_DSH_VERSION)", () => {
  it("is inside every package's engines.dsh", () => {
    const outside = [...packages, ...devBundles]
      .filter(
        (manifest) =>
          !semver.satisfies(UPSTREAM_DSH_VERSION, manifest.engines?.dsh ?? "", {
            includePrerelease: true,
          }),
      )
      .map((manifest) => `${manifest.name} engines.dsh ${manifest.engines?.dsh}`)
    expect(outside).toEqual([])
  })

  it("is the exact version of every DSH package any manifest names", () => {
    const unverified = [read(root), ...packages, ...devBundles].flatMap((manifest) =>
      DEPENDENCY_FIELDS.flatMap((field) =>
        Object.entries(manifest[field] ?? {})
          .filter(
            ([name, range]) =>
              name.startsWith("@deepseek-ai/dsh") && range !== UPSTREAM_DSH_VERSION,
          )
          .map(([name, range]) => `${manifest.name} ${field} ${name}@${range}`),
      ),
    )
    expect(unverified).toEqual([])
  })
})
