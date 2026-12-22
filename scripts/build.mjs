#!/usr/bin/env node
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import { build, context } from "esbuild"
import {
  isClient,
  isScript,
  rowEntries,
  rowsHostEntryPoints,
  scriptName,
  sourceEntries,
  validatedEntries,
} from "./build-entries.mjs"
import { clientBuildOptions, hostBuildOptions, splitHostBuildOptions } from "./build-options.mjs"
import {
  CLIENT_CHUNK_FILE,
  clientChunkDeps,
  clientChunkName,
  clientFactoryCode,
  clientRegistration,
  clientStaticChunks,
} from "./client-build.mjs"
import { HOST_SETUP_BUNDLE_DIR, writeHostSetupBundle } from "./host-setup-bundle.mjs"
import { CORE_DIRECTORY, ROWS_DIRECTORY, rowDirectoryNames } from "./package-kinds.mjs"

const root = fileURLToPath(new URL("..", import.meta.url))
const packagesRoot = join(root, "packages")
const watch = process.argv.includes("--watch")

function logged(label, onEnd = () => console.log(`rebuilt ${label}`)) {
  return {
    name: "log-build",
    setup(buildApi) {
      buildApi.onEnd(async (result) => {
        if (result.errors.length === 0) await onEnd(result)
      })
    },
  }
}

async function run(label, options) {
  if (watch) {
    const buildContext = await context({
      ...options,
      plugins: [...(options.plugins ?? []), logged(label)],
    })
    await buildContext.watch()
  } else {
    await build(options)
    console.log(`built ${label}`)
  }
}

function standaloneOptions(entry, outfile) {
  return {
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "es2022",
    logLevel: "warning",
  }
}

function workerOptions(entry, outfile) {
  return {
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    logLevel: "warning",
  }
}

async function buildScripts(label, entries, outDir) {
  for (const entry of entries) {
    const script = scriptName(entry)
    const outfile = join(outDir, `${script}.js`)
    const options =
      entry.folder === "standalone"
        ? standaloneOptions(entry.path, outfile)
        : workerOptions(entry.path, outfile)
    await run(`${label}/${script}.js`, options)
  }
}

async function writeClientOutputs(label, id, outDir, result) {
  if (result.outputFiles === undefined || result.metafile === undefined) {
    throw new Error(`${label}: the client build gave no outputs or metafile`)
  }
  const entry = result.outputFiles.find((file) => basename(file.path) === "client.js")
  if (entry === undefined) throw new Error(`${label}: the client build wrote no client.js`)
  const outputs = new Map(result.outputFiles.map((file) => [basename(file.path), file]))
  const staticChunks = new Set(clientStaticChunks(result.metafile, entry.path))
  const entryParts = []
  for (const name of staticChunks) {
    const file = outputs.get(name)
    if (file === undefined) throw new Error(`${label}: no output for static chunk ${name}`)
    const deps = clientChunkDeps(result.metafile, file.path)
    const code = await clientFactoryCode(file.text)
    entryParts.push(clientRegistration(id, code, { chunk: name, deps }))
  }
  const entryCode = await clientFactoryCode(entry.text)
  entryParts.push(
    clientRegistration(id, entryCode, {
      deps: clientChunkDeps(result.metafile, entry.path),
    }),
  )
  await writeFile(join(outDir, "client.js"), entryParts.join(""))
  const written = new Set(["client.js"])
  for (const file of result.outputFiles) {
    const name = basename(file.path)
    if (name === "client.js" || staticChunks.has(name)) continue
    const chunk = clientChunkName(name)
    const deps = clientChunkDeps(result.metafile, file.path)
    const code = await clientFactoryCode(file.text)
    await writeFile(join(outDir, name), clientRegistration(id, code, { chunk, deps }))
    written.add(name)
  }
  for (const name of await readdir(outDir)) {
    if (CLIENT_CHUNK_FILE.test(name) && !written.has(name)) await rm(join(outDir, name))
  }
  console.log(`built ${label}`)
}

async function buildClient(label, id, entry, outDir) {
  const options = clientBuildOptions(entry, outDir)
  if (watch) {
    const buildContext = await context({
      ...options,
      plugins: [
        ...options.plugins,
        logged(label, async (result) => {
          await writeClientOutputs(`${label} (rebuilt)`, id, outDir, result)
        }),
      ],
    })
    await buildContext.watch()
  } else {
    const result = await build(options)
    await writeClientOutputs(label, id, outDir, result)
  }
}

async function buildCore() {
  const packageDir = join(packagesRoot, CORE_DIRECTORY)
  const manifest = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"))
  const outDir = join(packageDir, "lib")
  const entries = validatedEntries(
    CORE_DIRECTORY,
    "package",
    sourceEntries(join(packageDir, "src")),
  )
  await mkdir(outDir, { recursive: true })
  const label = `${CORE_DIRECTORY}/lib`
  await buildScripts(label, entries.filter(isScript), outDir)
  for (const entry of entries.filter((item) => !isScript(item) && !isClient(item))) {
    const script = scriptName(entry)
    await run(`${label}/${script}.js`, hostBuildOptions(entry.path, join(outDir, `${script}.js`)))
  }
  const client = entries.find(isClient)
  if (client !== undefined) {
    await buildClient(`${label}/client.js`, manifest.name, client.path, outDir)
  }
}

async function buildRows() {
  const packageDir = join(packagesRoot, ROWS_DIRECTORY)
  const manifest = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"))
  const outDir = join(packageDir, "lib")
  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })

  for (const row of rowDirectoryNames(root)) {
    const entries = rowEntries(root, row)
    await buildScripts(`${ROWS_DIRECTORY}/lib/${row}`, entries.filter(isScript), join(outDir, row))
    const client = entries.find(isClient)
    if (client !== undefined) {
      await buildClient(`${ROWS_DIRECTORY}/lib/client.js`, manifest.name, client.path, outDir)
    }
  }
  const hostEntries = rowsHostEntryPoints(root)
  await run(
    `${ROWS_DIRECTORY}/lib (${hostEntries.length} host entries)`,
    splitHostBuildOptions(hostEntries, outDir),
  )
}

await buildCore()
await buildRows()

const bundle = await writeHostSetupBundle(root)
console.log(`built ${HOST_SETUP_BUNDLE_DIR} (sha256 ${bundle.sha256})`)

if (watch) {
  console.log("watching packages/*/src — press Ctrl+C to stop")
} else {
  console.log("build complete")
}
