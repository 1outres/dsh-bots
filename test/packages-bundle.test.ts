import { existsSync, readdirSync } from "node:fs"
import { builtinModules } from "node:module"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { build, type Metafile } from "esbuild"
import { describe, expect, it } from "vitest"
import { rowsHostEntryPoints } from "../scripts/build-entries.mjs"
// @ts-expect-error
import { hostBuildOptions, splitHostBuildOptions } from "../scripts/build-options.mjs"
import { CORE_DIRECTORY, ROWS_DIRECTORY } from "../scripts/package-kinds.mjs"
import { type PackageManifest, readManifest } from "./support/packages"

const root = fileURLToPath(new URL("..", import.meta.url))
const coreDirectory = join(root, "packages", CORE_DIRECTORY)
const rowsDirectory = join(root, "packages", ROWS_DIRECTORY)
const rowsLib = join(rowsDirectory, "lib")

function coreHostEntries(): string[] {
  const entries = [join(coreDirectory, "src", "index.ts")]
  for (const folder of ["modules", "plugins"]) {
    const path = join(coreDirectory, "src", folder)
    if (!existsSync(path)) continue
    for (const file of readdirSync(path).filter((name) => name.endsWith(".ts"))) {
      entries.push(join(path, file))
    }
  }
  return entries
}

async function coreMetafile(entry: string): Promise<Metafile> {
  const result = await build({
    ...hostBuildOptions(entry, "out.js"),
    write: false,
    metafile: true,
    logLevel: "silent",
  })
  if (result.metafile === undefined) throw new Error(`esbuild wrote no metafile for ${entry}`)
  return result.metafile
}

async function rowsMetafile(): Promise<Metafile> {
  const result = await build({
    ...splitHostBuildOptions(rowsHostEntryPoints(root), rowsLib),
    absWorkingDir: root,
    write: false,
    metafile: true,
    logLevel: "silent",
  })
  if (result.metafile === undefined) throw new Error("esbuild wrote no metafile for dsh-bots")
  return result.metafile
}

const libPath = (path: string) => relative(rowsLib, join(root, path))

function externalImports(metafile: Metafile): string[] {
  return Object.values(metafile.outputs).flatMap((output) =>
    output.imports.filter((item) => item.external).map((item) => item.path),
  )
}

function reachableExternals(metafile: Metafile, entryOut: string): Set<string> {
  const seen = new Set<string>()
  const externals = new Set<string>()
  const visit = (path: string) => {
    if (seen.has(path)) return
    seen.add(path)
    for (const item of metafile.outputs[path]?.imports ?? []) {
      if (item.external) externals.add(packageOf(item.path))
      else if (item.kind === "import-statement") visit(item.path)
    }
  }
  const start = Object.keys(metafile.outputs).find((path) => libPath(path) === `${entryOut}.js`)
  if (start === undefined) throw new Error(`no output for ${entryOut}`)
  visit(start)
  return externals
}

const packageOf = (specifier: string) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/")

const isBuiltin = (specifier: string) =>
  specifier.startsWith("node:") || builtinModules.includes(packageOf(specifier))

function declaredBy(manifest: PackageManifest): Set<string> {
  return new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ])
}

const undeclared = (specifiers: readonly string[], manifest: PackageManifest) => {
  const declared = declaredBy(manifest)
  return specifiers.filter((item) => !isBuiltin(item) && !declared.has(packageOf(item)))
}

describe("bot-core's host bundles", () => {
  it("contain no other package's code", async () => {
    const foreign: string[] = []
    for (const entry of coreHostEntries()) {
      for (const source of Object.keys((await coreMetafile(entry)).inputs)) {
        if (!source.startsWith(`packages/${CORE_DIRECTORY}/`)) foreign.push(`${entry}: ${source}`)
      }
    }
    expect(foreign).toEqual([])
  })

  it("import at run time only packages the manifest installs", async () => {
    const manifest = readManifest(coreDirectory)
    const found: string[] = []
    for (const entry of coreHostEntries()) {
      found.push(...undeclared(externalImports(await coreMetafile(entry)), manifest))
    }
    expect(found).toEqual([])
  })

  it("keeps the JSON import attribute of the DSH manifest it reads at run time", async () => {
    const result = await build({
      ...hostBuildOptions(join(coreDirectory, "src", "index.ts"), "out.js"),
      write: false,
      logLevel: "silent",
    })
    expect(result.outputFiles?.[0]?.text).toContain(
      'from "@deepseek-ai/dsh-agent/package.json" with { type: "json" }',
    )
  })
})

describe("the host bundle of dsh-bots", () => {
  it("contains no code from outside the package; bot-core stays a package import", async () => {
    const metafile = await rowsMetafile()
    const foreign = Object.keys(metafile.inputs).filter(
      (source) => !source.startsWith(`packages/${ROWS_DIRECTORY}/`),
    )
    expect(foreign).toEqual([])
    expect(new Set(externalImports(metafile).map(packageOf))).toContain("@loutres/dsh-bot-core")
  })

  it("imports at run time only packages the manifest installs", async () => {
    const metafile = await rowsMetafile()
    expect(undeclared(externalImports(metafile), readManifest(rowsDirectory))).toEqual([])
  })

  it("builds every source file into one output, so rows share one instance of common code", async () => {
    const metafile = await rowsMetafile()
    const owners = new Map<string, string[]>()
    for (const [output, { inputs }] of Object.entries(metafile.outputs)) {
      for (const input of Object.keys(inputs))
        owners.set(input, [...(owners.get(input) ?? []), output])
    }
    expect([...owners].filter(([, outputs]) => outputs.length > 1)).toEqual([])
  })

  it("keeps a module that reads files beside it (import.meta.url) in its row's entry", async () => {
    const metafile = await rowsMetafile()
    const result = await build({
      ...splitHostBuildOptions(rowsHostEntryPoints(root), rowsLib),
      absWorkingDir: root,
      write: false,
      logLevel: "silent",
    })
    const readers = (result.outputFiles ?? [])
      .filter((file) => file.text.includes("import.meta.url"))
      .map((file) => relative(rowsLib, file.path))
    expect(readers.filter((path) => path.startsWith("chunks/"))).toEqual([])
    expect(readers.length).toBeGreaterThan(0)
    expect(Object.keys(metafile.outputs).length).toBeGreaterThan(readers.length)
  })
})

const PROTOCOL_PACKAGES = ["imapflow", "nodemailer", "postal-mime"]

describe("the mail library's entry points", () => {
  it("keep the protocol libraries out of the main entry", async () => {
    const reached = reachableExternals(await rowsMetafile(), "mail/index")
    expect(PROTOCOL_PACKAGES.filter((name) => reached.has(name))).toEqual([])
  })

  it("load them from the IMAP entry", async () => {
    const reached = reachableExternals(await rowsMetafile(), "mail/imap")
    expect(PROTOCOL_PACKAGES.filter((name) => reached.has(name))).toEqual(PROTOCOL_PACKAGES)
  })

  it.each(["connector-google", "connector-outline", "connector-redmine"])(
    "let the %s row load no protocol library",
    async (row) => {
      const reached = reachableExternals(await rowsMetafile(), `${row}/index`)
      expect(PROTOCOL_PACKAGES.filter((name) => reached.has(name))).toEqual([])
    },
  )
})

describe("the built tree", () => {
  it("has a source for every export that points into lib/", () => {
    const manifest = readManifest(rowsDirectory)
    const outs = new Set([
      ...rowsHostEntryPoints(root).map((entry) => `./lib/${entry.out}.js`),
      "./lib/client.js",
    ])
    const missing = Object.entries(manifest.exports ?? {})
      .filter(([, target]) => target.startsWith("./lib/") && !outs.has(target))
      .map(([key]) => key)
    expect(missing).toEqual([])
  })
})
