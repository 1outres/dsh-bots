import { existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import {
  CORE_PACKAGE,
  CORE_ROW_ID,
  ROWS_DIRECTORY,
  rowDirectoryNames,
  rowIdOf,
  rowKind,
  rowNameOf,
  UI_ROW,
} from "./package-kinds.mjs"

export const ROW_RESOURCES_DIRECTORY = "rows"

function scriptNames(root, row, folders) {
  return folders.flatMap((folder) => {
    const directory = join(root, "packages", ROWS_DIRECTORY, "src", row, folder)
    if (!existsSync(directory)) return []
    return readdirSync(directory)
      .filter((file) => file.endsWith(".ts"))
      .map((file) => file.slice(0, -".ts".length))
      .sort()
  })
}

function rowExports(root, row) {
  const exports = { [`./${row}`]: `./lib/${row}/index.js` }
  const folders = rowKind(row) === "library" ? ["entries"] : ["plugins", "modules"]
  for (const script of scriptNames(root, row, folders)) {
    exports[`./${row}/${script}`] = `./lib/${row}/${script}.js`
  }
  if (rowKind(row) === "plugin") {
    exports[`./${row}/icon`] = `./${ROW_RESOURCES_DIRECTORY}/${row}/icon.svg`
    exports[`./${row}/locale/*.json`] = `./${ROW_RESOURCES_DIRECTORY}/${row}/locale/*.json`
  }
  return exports
}

export function expectedRowsExports(root) {
  const rows = rowDirectoryNames(root).filter((row) => row !== UI_ROW)
  return {
    ".": `./lib/${UI_ROW}/index.js`,
    "./client": "./lib/client.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg",
    ...Object.assign({}, ...rows.map((row) => rowExports(root, row))),
    "./package.json": "./package.json",
  }
}

export function expectedPatchRows(root) {
  const rows = rowDirectoryNames(root)
    .filter((row) => rowKind(row) !== "library")
    .map((row) => ({ id: rowIdOf(row), name: rowNameOf(row) }))
  return [...rows, { id: CORE_ROW_ID, name: CORE_PACKAGE }]
}
