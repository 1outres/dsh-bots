import { existsSync, readdirSync, readFileSync } from "node:fs"
import { builtinModules } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"
// @ts-expect-error
import { hostBuildOptions } from "../scripts/build-options.mjs"
import { builtDirectoryNames } from "./support/packages"

const root = fileURLToPath(new URL("..", import.meta.url))

function hostEntries(directory: string): string[] {
  const entries: string[] = []
  const index = join(directory, "src", "index.ts")
  if (existsSync(index)) entries.push(index)
  for (const folder of ["modules", "plugins", "entries"]) {
    const path = join(directory, "src", folder)
    if (!existsSync(path)) continue
    for (const file of readdirSync(path).filter((name) => name.endsWith(".ts"))) {
      entries.push(join(path, file))
    }
  }
  return entries
}

async function metafileOf(entry: string) {
  const result = await build({
    ...hostBuildOptions(entry, "out.js"),
    write: false,
    metafile: true,
    logLevel: "silent",
  })
  if (result.metafile === undefined) throw new Error(`esbuild wrote no metafile for ${entry}`)
  return result.metafile
}

async function bundledSources(entry: string): Promise<string[]> {
  return Object.keys((await metafileOf(entry)).inputs)
}

async function runtimeImports(entry: string): Promise<string[]> {
  const outputs = Object.values((await metafileOf(entry)).outputs)
  return outputs.flatMap((output) =>
    output.imports.filter((item) => item.external).map((item) => item.path),
  )
}

const packageOf = (specifier: string) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/")

const isBuiltin = (specifier: string) =>
  specifier.startsWith("node:") || builtinModules.includes(packageOf(specifier))

describe.each(builtDirectoryNames(root))("%s host bundles", (name) => {
  it("contain no other package's code", async () => {
    const foreign: string[] = []
    for (const entry of hostEntries(join(root, "packages", name))) {
      for (const source of await bundledSources(entry)) {
        if (!source.startsWith(`packages/${name}/`)) foreign.push(`${entry}: ${source}`)
      }
    }
    expect(foreign).toEqual([])
  })

  it("import at run time only packages their manifest installs", async () => {
    const directory = join(root, "packages", name)
    const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>
      peerDependencies?: Record<string, string>
    }
    const declared = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ])
    const undeclared: string[] = []
    for (const entry of hostEntries(directory)) {
      for (const specifier of await runtimeImports(entry)) {
        if (!isBuiltin(specifier) && !declared.has(packageOf(specifier))) {
          undeclared.push(`${entry}: ${specifier}`)
        }
      }
    }
    expect(undeclared).toEqual([])
  })
})

describe("bot-core's host bundle", () => {
  it("keeps the JSON import attribute of the DSH manifest it reads at run time", async () => {
    const result = await build({
      ...hostBuildOptions(join(root, "packages", "dsh-bot-core", "src", "index.ts"), "out.js"),
      write: false,
      logLevel: "silent",
    })
    expect(result.outputFiles?.[0]?.text).toContain(
      'from "@deepseek-ai/dsh-agent/package.json" with { type: "json" }',
    )
  })
})

const PROTOCOL_PACKAGES = ["imapflow", "nodemailer", "postal-mime"]

describe("the mail library's entry points", () => {
  const mail = join(root, "packages", "dsh-bot-mail", "src")

  it("keep the protocol libraries out of the main entry", async () => {
    const imports = (await runtimeImports(join(mail, "index.ts"))).map(packageOf)
    expect(imports.filter((name) => PROTOCOL_PACKAGES.includes(name))).toEqual([])
  })

  it("load them only from the IMAP entry", async () => {
    const imports = new Set((await runtimeImports(join(mail, "entries", "imap.ts"))).map(packageOf))
    expect(PROTOCOL_PACKAGES.filter((name) => imports.has(name))).toEqual(PROTOCOL_PACKAGES)
  })

  it.each(["dsh-bot-connector-google", "dsh-bot-connector-outline", "dsh-bot-connector-redmine"])(
    "let %s load only the main entry",
    async (name) => {
      const entry = join(root, "packages", name, "src", "index.ts")
      const imports = [...new Set(await runtimeImports(entry))]
      expect(imports.filter((specifier) => specifier.startsWith("@1outres/dsh-bot-mail"))).toEqual([
        "@1outres/dsh-bot-mail",
      ])
      expect(imports.map(packageOf).filter((name) => PROTOCOL_PACKAGES.includes(name))).toEqual([])
    },
  )
})
