import { existsSync, readdirSync } from "node:fs"
import { basename, join } from "node:path"
import { buildEntryProblems, ROWS_DIRECTORY, rowDirectoryNames, rowKind } from "./package-kinds.mjs"

const ENTRY_FOLDERS = ["standalone", "worker", "plugins", "entries", "modules"]

export function sourceEntries(unitDir) {
  const entries = []
  if (existsSync(join(unitDir, "index.ts"))) {
    entries.push({ folder: "", source: "index.ts", path: join(unitDir, "index.ts") })
  }
  const client = ["tsx", "ts"]
    .map((extension) => join(unitDir, "client", `index.${extension}`))
    .find((path) => existsSync(path))
  if (client !== undefined) entries.push({ folder: "client", source: "client/index", path: client })
  for (const folder of ENTRY_FOLDERS) {
    const directory = join(unitDir, folder)
    if (!existsSync(directory)) continue
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith(".ts"))
      .sort()) {
      entries.push({ folder, source: `${folder}/${file}`, path: join(directory, file) })
    }
  }
  return entries
}

export function scriptName(entry) {
  return entry.folder === "" ? "index" : basename(entry.path, ".ts")
}

export function isScript(entry) {
  return entry.folder === "standalone" || entry.folder === "worker"
}

export function isClient(entry) {
  return entry.folder === "client"
}

export function claimOutputs(unit, entries) {
  const outputs = new Map()
  for (const entry of entries) {
    const output = isClient(entry) ? "client" : scriptName(entry)
    const previous = outputs.get(output)
    if (previous !== undefined) {
      throw new Error(`${unit}: ${entry.source} and ${previous} both build to lib/${output}.js`)
    }
    outputs.set(output, entry.source)
  }
}

export function validatedEntries(unit, kind, entries) {
  const problems = buildEntryProblems(
    unit,
    kind,
    entries.map((entry) => entry.source),
  )
  if (problems.length > 0) throw new Error(problems.join("; "))
  claimOutputs(unit, entries)
  return entries
}

export function rowEntries(root, row) {
  const all = sourceEntries(join(root, "packages", ROWS_DIRECTORY, "src", row))
  const kind = rowKind(row)
  const entries = kind === "plugin" ? all.filter((entry) => !isClient(entry)) : all
  return validatedEntries(`${ROWS_DIRECTORY}/${row}`, kind, entries)
}

export function rowsHostEntryPoints(root) {
  return rowDirectoryNames(root).flatMap((row) =>
    rowEntries(root, row)
      .filter((entry) => !isScript(entry) && !isClient(entry))
      .map((entry) => ({ in: entry.path, out: `${row}/${scriptName(entry)}` })),
  )
}
