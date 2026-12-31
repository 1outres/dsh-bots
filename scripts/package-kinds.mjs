import { readdirSync } from "node:fs"
import { join } from "node:path"

export const SCOPE = "@loutres"
export const CORE_DIRECTORY = "dsh-bot-core"
export const CORE_PACKAGE = `${SCOPE}/${CORE_DIRECTORY}`
export const CORE_ROW_ID = "bot-core"
export const ROWS_DIRECTORY = "dsh-bots"
export const ROWS_PACKAGE = `${SCOPE}/${ROWS_DIRECTORY}`
export const PACKAGE_DIRECTORIES = [CORE_DIRECTORY, ROWS_DIRECTORY]
export const PLATFORM_PACKAGES = [`${SCOPE}/dsh-connectors`, `${SCOPE}/dsh-connectors-default`]
export const UI_ROW = "ui"
export const LIBRARY_ROWS = ["android-device", "handoff", "vm-agent"]
export const ROW_ID_PREFIX = "bot-"

export const ENTRY = "index.ts"
export const CLIENT_ENTRY = "client/index"
export const LIBRARY_ENTRIES_DIRECTORY = "entries/"
export const PLUGIN_ENTRY_DIRECTORIES = ["plugins/", "modules/", "standalone/", "worker/"]

export function rowKind(row) {
  if (row === UI_ROW) return "ui"
  return LIBRARY_ROWS.includes(row) ? "library" : "plugin"
}

export function rowIdOf(row) {
  return `${ROW_ID_PREFIX}${row}`
}

export function rowNameOf(row) {
  return row === UI_ROW ? ROWS_PACKAGE : `${ROWS_PACKAGE}/${row}`
}

export function isPlatformRow(row) {
  const name = row?.name
  return (
    typeof name === "string" &&
    PLATFORM_PACKAGES.some(
      (packageName) => name === packageName || name.startsWith(`${packageName}/`),
    )
  )
}

export function rowDirectoryNames(root) {
  return readdirSync(join(root, "packages", ROWS_DIRECTORY, "src"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

export function pluginRowNames(root) {
  return rowDirectoryNames(root).filter((row) => rowKind(row) === "plugin")
}

export function libraryRowNames(root) {
  return rowDirectoryNames(root).filter((row) => rowKind(row) === "library")
}

const startsWithAny = (entry, folders) => folders.some((folder) => entry.startsWith(folder))

function packageEntryProblems(unit, entries) {
  return entries
    .filter((entry) => entry.startsWith(LIBRARY_ENTRIES_DIRECTORY))
    .map((entry) => `${unit} is a plugin: ${entry} is only for libraries`)
}

function libraryEntryProblems(unit, entries) {
  if (!entries.includes(ENTRY)) return [`${unit} is a library: it needs ${ENTRY}`]
  return entries
    .filter((entry) => entry !== ENTRY && !entry.startsWith(LIBRARY_ENTRIES_DIRECTORY))
    .map(
      (entry) =>
        `${unit} is a library: it builds only ${ENTRY} and ${LIBRARY_ENTRIES_DIRECTORY}, not ${entry}`,
    )
}

function pluginRowEntryProblems(unit, entries) {
  if (!entries.includes(ENTRY)) return [`${unit} is a plugin row: it needs ${ENTRY}`]
  return entries
    .filter((entry) => entry !== ENTRY && !startsWithAny(entry, PLUGIN_ENTRY_DIRECTORIES))
    .map((entry) =>
      entry.startsWith(LIBRARY_ENTRIES_DIRECTORY)
        ? `${unit} is a plugin row: ${entry} is only for libraries`
        : `${unit} is a plugin row: ${entry} is not a build entry; the ${UI_ROW} row loads its client`,
    )
}

function uiEntryProblems(unit, entries) {
  const missing = [ENTRY, CLIENT_ENTRY].filter((entry) => !entries.includes(entry))
  if (missing.length > 0) return [`${unit} is the UI row: it needs ${missing.join(" and ")}`]
  return entries
    .filter((entry) => entry !== ENTRY && entry !== CLIENT_ENTRY)
    .map(
      (entry) => `${unit} is the UI row: it builds only ${ENTRY} and ${CLIENT_ENTRY}, not ${entry}`,
    )
}

export function buildEntryProblems(unit, kind, entries) {
  switch (kind) {
    case "package":
      return packageEntryProblems(unit, entries)
    case "library":
      return libraryEntryProblems(unit, entries)
    case "plugin":
      return pluginRowEntryProblems(unit, entries)
    case "ui":
      return uiEntryProblems(unit, entries)
    default:
      throw new Error(`unknown kind ${kind} of ${unit}`)
  }
}
