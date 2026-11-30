import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { buildEntryProblems } from "../scripts/package-kinds.mjs"
import {
  BUNDLE_DIRECTORY,
  clientDictionaryProblems,
  colorDistance,
  commonManifestProblems,
  displayResourceProblems,
  displayTextProblems,
  entryExportProblems,
  libraryDirectoryNames,
  libraryEntryProblems,
  libraryManifestProblems,
  type PackageManifest,
  pluginDirectoryNames,
  pluginManifestProblems,
  readManifest,
  rowIdOf,
  SCOPE,
  shownManifestProblems,
  tileColorOf,
} from "./support/packages"

const root = fileURLToPath(new URL("..", import.meta.url))
const bundleDirectory = join(root, "packages", BUNDLE_DIRECTORY)
const bundle = readManifest(bundleDirectory)
const plugins = pluginDirectoryNames(root)
const libraries = libraryDirectoryNames(root)
const shownDirectories = [...plugins, BUNDLE_DIRECTORY]
const packageDirectories = [...plugins, ...libraries, BUNDLE_DIRECTORY]

const MIN_TILE_DISTANCE = 48

describe.each(plugins)("%s", (directoryName) => {
  const directory = join(root, "packages", directoryName)

  it("shares the repository manifest conventions", () => {
    expect(commonManifestProblems(directory, directoryName, bundle)).toEqual([])
    expect(shownManifestProblems(directory)).toEqual([])
    expect(pluginManifestProblems(directory, directoryName)).toEqual([])
  })

  it("ships an en and ja title, description and icon", () => {
    expect(displayResourceProblems(directory)).toEqual([])
    expect(displayTextProblems(directory)).toEqual([])
  })

  it("translates its client copy into en and ja", async () => {
    expect(await clientDictionaryProblems(directory)).toEqual([])
  })
})

describe.each(libraries)("%s (library)", (directoryName) => {
  const directory = join(root, "packages", directoryName)

  it("shares the repository manifest conventions of a library", async () => {
    expect(commonManifestProblems(directory, directoryName, bundle)).toEqual([])
    expect(libraryManifestProblems(directory)).toEqual([])
    expect(await libraryEntryProblems(directory)).toEqual([])
    expect(displayTextProblems(directory)).toEqual([])
  })

  it("is no plugin: no locale, icon, cordis.patch or plugin entry", () => {
    expect(
      ["locale", "icon.svg", "cordis.patch.yml"].filter((name) =>
        existsSync(join(directory, name)),
      ),
    ).toEqual([])
  })
})

describe("libraryEntryProblems", () => {
  const structure = join(root, "test", "fixtures", "structure", "packages")

  it("finds a plugin entry exported by any entry point, however it is written", async () => {
    expect(await libraryEntryProblems(join(structure, "dsh-bot-library-bad"))).toEqual([
      "src/index.ts exports the plugin entry apply",
      "src/entries/extra.ts exports the plugin entry inject",
    ])
    expect(await libraryEntryProblems(join(structure, "dsh-bot-library-good"))).toEqual([])
  })
})

describe("the package kinds", () => {
  it("let a library build only its src/index.ts and src/entries/", () => {
    expect(buildEntryProblems("dsh-bot-mail", ["src/index.ts"])).toEqual([])
    expect(buildEntryProblems("dsh-bot-mail", ["src/index.ts", "src/entries/imap.ts"])).toEqual([])
    expect(buildEntryProblems("dsh-bot-mail", ["src/index.ts", "src/client/index"])).toEqual([
      "dsh-bot-mail is a library: it builds only src/index.ts and src/entries/, not src/client/index",
    ])
    expect(buildEntryProblems("dsh-bot-vm", ["src/index.ts", "src/entries/x.ts"])).toEqual([
      "dsh-bot-vm is a plugin: src/entries/x.ts is only for libraries",
    ])
    expect(buildEntryProblems("dsh-bot-mail", [])).toEqual([
      "dsh-bot-mail is a library: it needs src/index.ts",
    ])
    expect(buildEntryProblems("dsh-bot-vm", ["src/index.ts", "src/client/index"])).toEqual([])
  })

  it("know every package directory", () => {
    const named = readdirSync(join(root, "packages"))
      .filter((name) => name !== BUNDLE_DIRECTORY)
      .sort()
    expect([...plugins, ...libraries].sort()).toEqual(named)
  })

  it("list the mail library as a library", () => {
    expect(libraries).toEqual(["dsh-bot-mail"])
    expect(plugins).not.toContain("dsh-bot-mail")
  })
})

describe(BUNDLE_DIRECTORY, () => {
  it("shares the repository manifest conventions", () => {
    expect(commonManifestProblems(bundleDirectory, BUNDLE_DIRECTORY, bundle)).toEqual([])
    expect(shownManifestProblems(bundleDirectory)).toEqual([])
  })

  it("ships an en and ja title, description and icon", () => {
    expect(displayResourceProblems(bundleDirectory)).toEqual([])
    expect(displayTextProblems(bundleDirectory)).toEqual([])
  })

  it("depends on every plugin package", () => {
    const expected = Object.fromEntries(plugins.map((name) => [`${SCOPE}/${name}`, "workspace:*"]))
    expect(bundle.dependencies).toEqual(expected)
  })

  it("inserts one row for every plugin package", () => {
    const patch = readFileSync(join(bundleDirectory, "cordis.patch.yml"), "utf8")
    for (const name of plugins) {
      expect(patch).toContain(`    - id: ${rowIdOf(name)}\n      name: "${SCOPE}/${name}"`)
    }
  })
})

describe("every package", () => {
  const manifests = packageDirectories.map((name) => readManifest(join(root, "packages", name)))

  it("asks for the same version range of a shared dependency", () => {
    const ranges = new Map<string, Set<string>>()
    const fields = ["dependencies", "peerDependencies", "devDependencies"] as const
    for (const manifest of manifests) {
      for (const field of fields) {
        for (const [name, range] of Object.entries(manifest[field] ?? {})) {
          if (range.startsWith("workspace:")) continue
          ranges.set(name, (ranges.get(name) ?? new Set()).add(range))
        }
      }
    }
    const mixed = [...ranges]
      .filter(([, set]) => set.size > 1)
      .map(([name, set]) => `${name}: ${[...set].join(", ")}`)
    expect(mixed).toEqual([])
  })

  it("has an icon tile color no other package is close to", () => {
    const tiles = shownDirectories.map((name) => {
      const svg = readFileSync(join(root, "packages", name, "icon.svg"), "utf8")
      return [name, tileColorOf(svg) ?? "#000000"] as const
    })
    const close: string[] = []
    for (const [index, [name, color]] of tiles.entries()) {
      for (const [other, otherColor] of tiles.slice(index + 1)) {
        if (colorDistance(color, otherColor) < MIN_TILE_DISTANCE) {
          close.push(`${name} ${color} ~ ${other} ${otherColor}`)
        }
      }
    }
    expect(close).toEqual([])
  })

  it("ask for a workspace package as workspace:* or, as a peer, workspace:^<version>", () => {
    const allowed = ["workspace:*", `workspace:^${bundle.version}`]
    const other: string[] = []
    for (const manifest of manifests) {
      for (const field of ["dependencies", "peerDependencies", "devDependencies"] as const) {
        for (const [name, range] of Object.entries(manifest[field] ?? {})) {
          if (name.startsWith(`${SCOPE}/`) && !allowed.includes(range)) {
            other.push(`${manifest.name} ${field}.${name}: ${range}`)
          }
        }
      }
    }
    expect(other).toEqual([])
  })

  it("all carry one version", () => {
    const versions = new Set(manifests.map((manifest: PackageManifest) => manifest.version))
    expect([...versions]).toEqual([bundle.version])
  })
})
describe("entryExportProblems", () => {
  it("refuses two sources that build to the same lib/<name>.js", () => {
    const directory = mkdtempSync(join(tmpdir(), "entries-"))
    try {
      mkdirSync(join(directory, "src", "plugins"), { recursive: true })
      mkdirSync(join(directory, "src", "worker"), { recursive: true })
      writeFileSync(join(directory, "src", "plugins", "client.ts"), "")
      writeFileSync(join(directory, "src", "plugins", "sw.ts"), "")
      writeFileSync(join(directory, "src", "worker", "sw.ts"), "")
      const manifest = {
        name: "x",
        exports: { "./client": "./lib/client.js", "./sw": "./lib/sw.js" },
      } as unknown as PackageManifest
      expect(entryExportProblems(directory, manifest)).toEqual([
        "src/plugins/client.ts and src/client/ both build to lib/client.js",
        "src/worker/sw.ts and src/plugins/sw.ts both build to lib/sw.js",
      ])
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
