#!/usr/bin/env node
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { isMap, isSeq, parseDocument, Scalar } from "yaml"
import { LIBRARY_ROWS, ROWS_DIRECTORY, rowIdOf, rowNameOf, UI_ROW } from "./package-kinds.mjs"
import { ROW_RESOURCES_DIRECTORY } from "./rows-manifest.mjs"

const PLACEHOLDER_TILE = "#6B7280"
const HEADER_EXPORTS = new Set([".", "./client", "./cordis.patch.yml", "./locale/*.json", "./icon"])
const LAST_EXPORT = "./package.json"

export function titleOf(name) {
  const words = name.split("-")
  return [words[0].charAt(0).toUpperCase() + words[0].slice(1), ...words.slice(1)].join(" ")
}

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

function localeOf(title, description) {
  return { meta: { title, description } }
}

function iconOf(title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64" fill="none" role="img" aria-labelledby="title">
  <title id="title">${title}</title>
  <rect x="2" y="2" width="60" height="60" rx="14" fill="${PLACEHOLDER_TILE}"/>
  <rect x="16" y="16" width="32" height="32" rx="6" fill="#FFFFFF" fill-opacity="0.95"/>
</svg>
`
}

function hostEntry(name) {
  return `import type { Context } from "@deepseek-ai/cordis"

export const name = "${rowIdOf(name)}"

export function apply(_ctx: Context): void {}
`
}

function patchRowsOf(document, path) {
  if (document.errors.length > 0) throw new Error(`${path}: ${document.errors[0].message}`)
  if (!isSeq(document.contents)) throw new Error(`${path} is not a list of patch operations`)
  const inserts = document.contents.items.filter(
    (operation) => isMap(operation) && operation.has("insert"),
  )
  if (inserts.length !== 1) {
    throw new Error(`${path} has ${inserts.length} insert operations; expected exactly one`)
  }
  const rows = inserts[0].get("insert")
  if (!isSeq(rows)) throw new Error(`${path}: insert is not a list of rows`)
  return rows
}

function withPatchRow(patch, path, name) {
  const document = parseDocument(patch)
  const rows = patchRowsOf(document, path)
  const id = rowIdOf(name)
  if (rows.items.some((row) => isMap(row) && row.get("id") === id)) {
    throw new Error(`${path} already inserts ${id}`)
  }
  const quotedName = new Scalar(rowNameOf(name))
  quotedName.type = Scalar.QUOTE_DOUBLE
  rows.add(document.createNode({ id, name: quotedName }))
  return document.toString()
}

const rowOfExport = (key) => key.split("/")[1]

export function withRowExports(exports, name) {
  const added = {
    [`./${name}`]: `./lib/${name}/index.js`,
    [`./${name}/icon`]: `./${ROW_RESOURCES_DIRECTORY}/${name}/icon.svg`,
    [`./${name}/locale/*.json`]: `./${ROW_RESOURCES_DIRECTORY}/${name}/locale/*.json`,
  }
  const entries = Object.entries(exports)
  const at = entries.findIndex(
    ([key]) => !HEADER_EXPORTS.has(key) && (key === LAST_EXPORT || rowOfExport(key) > name),
  )
  if (at < 0) throw new Error(`the exports of ${ROWS_DIRECTORY} lack ${LAST_EXPORT}`)
  return Object.fromEntries([
    ...entries.slice(0, at),
    ...Object.entries(added),
    ...entries.slice(at),
  ])
}

export async function createPlugin(root, name) {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new Error(`invalid plugin name "${name}": use lowercase kebab-case`)
  }
  if (name === UI_ROW || LIBRARY_ROWS.includes(name)) {
    throw new Error(`"${name}" is a reserved row name`)
  }
  const packageDir = join(root, "packages", ROWS_DIRECTORY)
  const sourceDir = join(packageDir, "src", name)
  const resourceDir = join(packageDir, ROW_RESOURCES_DIRECTORY, name)
  const manifestPath = join(packageDir, "package.json")
  const patchPath = join(packageDir, "cordis.patch.yml")

  for (const directory of [sourceDir, resourceDir]) {
    if (existsSync(directory)) throw new Error(`${directory} already exists`)
  }
  const patch = withPatchRow(await readFile(patchPath, "utf8"), patchPath, name)
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
  manifest.exports = withRowExports(manifest.exports, name)
  const title = titleOf(name)

  await mkdir(sourceDir, { recursive: true })
  await mkdir(join(resourceDir, "locale"), { recursive: true })
  await mkdir(join(packageDir, "test", name), { recursive: true })
  await writeFile(join(sourceDir, "index.ts"), hostEntry(name))
  await writeFile(
    join(resourceDir, "locale", "en.json"),
    json(localeOf(title, "TODO: describe what the plugin adds, in one or two sentences.")),
  )
  await writeFile(
    join(resourceDir, "locale", "ja.json"),
    json(localeOf("TODO: 日本語のタイトル", "TODO: プラグインが加えるものを一、二文で書く。")),
  )
  await writeFile(join(resourceDir, "icon.svg"), iconOf(title))
  await writeFile(
    join(resourceDir, "README.md"),
    `# ${rowNameOf(name)}\n\nTODO: describe what the plugin adds and how to configure it. Row id \`${rowIdOf(name)}\`.\n`,
  )
  await writeFile(manifestPath, json(manifest))
  await writeFile(patchPath, patch)

  return { rowId: rowIdOf(name), rowName: rowNameOf(name) }
}

async function main() {
  const root = fileURLToPath(new URL("..", import.meta.url))
  const requested = process.argv[2]
  if (requested === undefined || requested.length === 0) {
    console.error("usage: pnpm new-plugin <kebab-case-name>")
    process.exit(1)
  }
  try {
    const { rowId, rowName } = await createPlugin(root, requested)
    console.log(`created the row ${rowName} (id ${rowId}) in packages/${ROWS_DIRECTORY}`)
    console.log(
      `next: write the TODO texts and the icon in packages/${ROWS_DIRECTORY}/${ROW_RESOURCES_DIRECTORY}/${requested}, then pnpm build && pnpm test`,
    )
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main()
