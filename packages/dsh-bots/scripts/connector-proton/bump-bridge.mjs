#!/usr/bin/env node
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const version = process.argv[2]
if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
  console.error(
    "usage: node packages/dsh-bots/scripts/connector-proton/bump-bridge.mjs <version, like 3.27.3>",
  )
  process.exit(1)
}

const source = fileURLToPath(
  new URL("../../src/connector-proton/host/bridge/bump.ts", import.meta.url),
)
const directory = await mkdtemp(join(tmpdir(), "bump-bridge-"))
try {
  const outfile = join(directory, "bump.mjs")
  await build({
    entryPoints: [source],
    outfile,
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    loader: { ".txt": "text" },
    logLevel: "warning",
    banner: {
      js: "import * as bumpModule from 'node:module'; const require = bumpModule.createRequire(import.meta.url);",
    },
  })
  const { bumpBridge } = await import(pathToFileURL(outfile).href)
  const later = (work, ms) => {
    const timer = setTimeout(work, ms)
    return () => clearTimeout(timer)
  }
  console.log(await bumpBridge(version, { later }))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  await rm(directory, { recursive: true, force: true })
}
