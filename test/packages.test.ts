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
import {
  buildEntryProblems,
  CORE_DIRECTORY,
  CORE_PACKAGE,
  CORE_ROW_ID,
  libraryRowNames,
  PACKAGE_DIRECTORIES,
  pluginRowNames,
  ROWS_DIRECTORY,
  rowDirectoryNames,
  rowIdOf,
  SCOPE,
  UI_ROW,
} from "../scripts/package-kinds.mjs"
import {
  clientDictionaryProblems,
  colorDistance,
  commonManifestProblems,
  corePatchProblems,
  descriptionProblems,
  displayResourceProblems,
  displayTextProblems,
  entryExportProblems,
  libraryEntryProblems,
  type PackageManifest,
  ROWS_LICENSE,
  readManifest,
  rowResourceDirectory,
  rowSourceDirectory,
  rowsManifestProblems,
  tileColorOf,
} from "./support/packages"

const root = fileURLToPath(new URL("..", import.meta.url))
const coreDirectory = join(root, "packages", CORE_DIRECTORY)
const rowsDirectory = join(root, "packages", ROWS_DIRECTORY)
const core = readManifest(coreDirectory)
const rows = readManifest(rowsDirectory)
const plugins = pluginRowNames(root)
const libraries = libraryRowNames(root)

const MIN_TILE_DISTANCE = 48

describe("the packages", () => {
  it("are bot-core and dsh-bots only", () => {
    expect(readdirSync(join(root, "packages")).sort()).toEqual([...PACKAGE_DIRECTORIES].sort())
  })
})

describe(CORE_DIRECTORY, () => {
  it("shares the repository manifest conventions", () => {
    expect(commonManifestProblems(coreDirectory, CORE_DIRECTORY, rows)).toEqual([])
    expect(entryExportProblems(coreDirectory, core)).toEqual([])
    expect(corePatchProblems(coreDirectory, CORE_ROW_ID)).toEqual([])
  })

  it("ships an en and ja title, description and icon", () => {
    expect(displayResourceProblems(coreDirectory)).toEqual([])
    expect(displayTextProblems(coreDirectory)).toEqual([])
    expect(descriptionProblems(core)).toEqual([])
  })

  it("translates its client copy into en and ja", async () => {
    expect(await clientDictionaryProblems(join(coreDirectory, "src", "client"))).toEqual([])
  })
})

describe(ROWS_DIRECTORY, () => {
  it("shares the repository manifest conventions", () => {
    expect(commonManifestProblems(rowsDirectory, ROWS_DIRECTORY, core, ROWS_LICENSE)).toEqual([])
  })

  it("exports every row, its icon and locale, and inserts the UI row, bot-core's row and every plugin row", () => {
    expect(rowsManifestProblems(root)).toEqual([])
  })

  it("ships an en and ja title, description and icon for itself and its UI row", () => {
    expect(displayResourceProblems(rowsDirectory)).toEqual([])
    expect(displayTextProblems(rowsDirectory)).toEqual([])
    expect(descriptionProblems(rows)).toEqual([])
  })

  it("installs bot-core with itself, as a dependency and not a peer", () => {
    expect(rows.dependencies?.[CORE_PACKAGE]).toBe("workspace:*")
    expect(rows.peerDependencies?.[CORE_PACKAGE]).toBeUndefined()
  })
})

describe.each(plugins)("the %s row", (row) => {
  it("ships an en and ja title, description and icon", () => {
    expect(displayResourceProblems(rowResourceDirectory(root, row))).toEqual([])
    expect(displayTextProblems(rowResourceDirectory(root, row))).toEqual([])
  })

  it("translates its client copy into en and ja", async () => {
    expect(await clientDictionaryProblems(join(rowSourceDirectory(root, row), "client"))).toEqual(
      [],
    )
  })
})

describe.each(libraries)("the %s library", (row) => {
  it("exports no plugin entry from any entry point", async () => {
    expect(await libraryEntryProblems(rowSourceDirectory(root, row))).toEqual([])
  })

  it("is no row: no locale, icon or client", () => {
    const resources = rowResourceDirectory(root, row)
    expect(
      [
        join(resources, "locale"),
        join(resources, "icon.svg"),
        join(rowSourceDirectory(root, row), "client"),
      ].filter((path) => existsSync(path)),
    ).toEqual([])
  })
})

describe("libraryEntryProblems", () => {
  const structure = join(root, "test", "fixtures", "structure", "packages")

  it("finds a plugin entry exported by any entry point, however it is written", async () => {
    expect(await libraryEntryProblems(join(structure, "dsh-bot-library-bad", "src"))).toEqual([
      "index.ts exports the plugin entry apply",
      "entries/extra.ts exports the plugin entry inject",
    ])
    expect(await libraryEntryProblems(join(structure, "dsh-bot-library-good", "src"))).toEqual([])
  })
})

describe("the package kinds", () => {
  it("let a library row build only its index.ts and entries/", () => {
    expect(buildEntryProblems("mail", "library", ["index.ts"])).toEqual([])
    expect(buildEntryProblems("mail", "library", ["index.ts", "entries/imap.ts"])).toEqual([])
    expect(buildEntryProblems("mail", "library", ["index.ts", "client/index"])).toEqual([
      "mail is a library: it builds only index.ts and entries/, not client/index",
    ])
    expect(buildEntryProblems("mail", "library", [])).toEqual([
      "mail is a library: it needs index.ts",
    ])
  })

  it("let a plugin row build its index.ts, plugins, modules and scripts, not a client", () => {
    expect(
      buildEntryProblems("vm", "plugin", [
        "index.ts",
        "plugins/ssh.ts",
        "standalone/guest-proxy.ts",
      ]),
    ).toEqual([])
    expect(buildEntryProblems("vm", "plugin", ["index.ts", "entries/x.ts"])).toEqual([
      "vm is a plugin row: entries/x.ts is only for libraries",
    ])
    expect(buildEntryProblems("vm", "plugin", ["index.ts", "client/index"])).toEqual([
      "vm is a plugin row: client/index is not a build entry; the ui row loads its client",
    ])
    expect(buildEntryProblems("vm", "plugin", ["plugins/ssh.ts"])).toEqual([
      "vm is a plugin row: it needs index.ts",
    ])
  })

  it("let the UI row build exactly its index.ts and the package's client", () => {
    expect(buildEntryProblems("ui", "ui", ["index.ts", "client/index"])).toEqual([])
    expect(buildEntryProblems("ui", "ui", ["index.ts"])).toEqual([
      "ui is the UI row: it needs client/index",
    ])
    expect(buildEntryProblems("ui", "ui", ["index.ts", "client/index", "plugins/x.ts"])).toEqual([
      "ui is the UI row: it builds only index.ts and client/index, not plugins/x.ts",
    ])
  })

  it("let bot-core build anything but library entries", () => {
    expect(buildEntryProblems(CORE_DIRECTORY, "package", ["index.ts", "client/index"])).toEqual([])
    expect(buildEntryProblems(CORE_DIRECTORY, "package", ["entries/x.ts"])).toEqual([
      `${CORE_DIRECTORY} is a plugin: entries/x.ts is only for libraries`,
    ])
  })

  it("know every row directory", () => {
    expect([UI_ROW, ...plugins, ...libraries].sort()).toEqual(rowDirectoryNames(root))
  })

  it("list the Android device, the handoff and the VM agent parts as the library rows", () => {
    expect(libraries).toEqual(["android-device", "handoff", "vm-agent"])
  })

  it("keep the row ids of the packages they replace", () => {
    expect(plugins.map(rowIdOf)).toEqual([
      "bot-connector-android",
      "bot-connector-browser",
      "bot-connector-desktop",
      "bot-connector-phone",
      "bot-discord",
      "bot-matrix",
      "bot-vault-1password",
      "bot-vault-bitwarden",
      "bot-vm",
      "bot-web",
    ])
  })
})

describe("the UI row's client", () => {
  it("applies the client of every row that has one", () => {
    const source = readFileSync(
      join(rowSourceDirectory(root, UI_ROW), "client", "index.ts"),
      "utf8",
    )
    const withClient = plugins.filter((row) =>
      existsSync(join(rowSourceDirectory(root, row), "client")),
    )
    expect(withClient.filter((row) => !source.includes(`from "../../${row}/client"`))).toEqual([])
  })
})

describe("every package", () => {
  const manifests = [core, rows]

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

  it("has an icon tile color no other package or row is close to", () => {
    const icons = [
      [CORE_DIRECTORY, join(coreDirectory, "icon.svg")],
      [ROWS_DIRECTORY, join(rowsDirectory, "icon.svg")],
      ...plugins.map((row) => [row, join(rowResourceDirectory(root, row), "icon.svg")]),
    ] as const
    const tiles = icons.map(
      ([name, path]) => [name, tileColorOf(readFileSync(path, "utf8")) ?? "#000000"] as const,
    )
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
    const workspacePackages = new Set(
      PACKAGE_DIRECTORIES.map((directory) => `${SCOPE}/${directory}`),
    )
    const allowed = ["workspace:*", `workspace:^${core.version}`]
    const other: string[] = []
    for (const manifest of manifests) {
      for (const field of ["dependencies", "peerDependencies", "devDependencies"] as const) {
        for (const [name, range] of Object.entries(manifest[field] ?? {})) {
          if (workspacePackages.has(name) && !allowed.includes(range)) {
            other.push(`${manifest.name} ${field}.${name}: ${range}`)
          }
        }
      }
    }
    expect(other).toEqual([])
  })

  it("all carry one version", () => {
    const versions = new Set(manifests.map((manifest: PackageManifest) => manifest.version))
    expect([...versions]).toEqual([core.version])
  })
})

describe("the local connector platform link", () => {
  it("is not committed in any manifest or pnpm-workspace.yaml", () => {
    const files = [
      join(root, "package.json"),
      join(coreDirectory, "package.json"),
      join(rowsDirectory, "package.json"),
      join(root, "pnpm-workspace.yaml"),
    ]
    expect(files.filter((path) => readFileSync(path, "utf8").includes("link:"))).toEqual([])
  })

  it("is not recorded for the platform packages in pnpm-lock.yaml", () => {
    const lockfile = readFileSync(join(root, "pnpm-lock.yaml"), "utf8")
    expect(lockfile.match(/link:[^\n]*(?:dsh-connectors)[^\n]*/g) ?? []).toEqual([])
    expect(
      lockfile.match(/(?:dsh-connectors)[^\n]*\n\s+(?:specifier|version): link:[^\n]*/g) ?? [],
    ).toEqual([])
  })
})

describe("the connector platform resolution", () => {
  it("comes from node_modules, not a source path in tsconfig.json or vitest.config.ts", () => {
    for (const file of ["tsconfig.json", "vitest.config.ts"]) {
      expect(readFileSync(join(root, file), "utf8")).not.toContain("dsh-connectors")
    }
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
