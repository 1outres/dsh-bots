import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { UI_ROW } from "../../scripts/package-kinds.mjs"

const SPECIFIER = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']*)["']/g
const PUBLIC_PATHS = ["", "index", "index.ts", "index.tsx"]
const UI_PATHS = ["client", "client/index", "client/index.ts", "client/index.tsx"]

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
}

function isPublicPath(path: string, importer: string): boolean {
  const normalized = path.split(sep).join("/")
  if (PUBLIC_PATHS.includes(normalized)) return true
  if (/^entries\/[^/]+$/.test(normalized)) return true
  return importer === UI_ROW && UI_PATHS.includes(normalized)
}

export function crossRowImportProblems(
  sourceRoot: string,
  resourceRoot: string,
  allowedOutside: readonly string[],
): string[] {
  const problems: string[] = []
  const rows = readdirSync(sourceRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  for (const row of rows) {
    for (const file of sourceFiles(join(sourceRoot, row))) {
      for (const match of readFileSync(file, "utf8").matchAll(SPECIFIER)) {
        const specifier = match[1] as string
        const target = resolve(dirname(file), specifier)
        const fromRoot = relative(sourceRoot, target)
        const where = `${relative(sourceRoot, file)} imports ${specifier}`
        if (fromRoot.startsWith("..")) {
          const ownResource = !relative(join(resourceRoot, row), target).startsWith("..")
          if (!ownResource && !allowedOutside.some((path) => resolve(path) === target)) {
            problems.push(`${where}, which is outside the rows`)
          }
          continue
        }
        const [targetRow, ...rest] = fromRoot.split(sep)
        if (targetRow === row) continue
        if (targetRow === undefined || !existsSync(join(sourceRoot, targetRow))) {
          problems.push(`${where}, which is no row`)
        } else if (!isPublicPath(rest.join(sep), row)) {
          problems.push(`${where}, inside the ${targetRow} row; import its index or entries/`)
        }
      }
    }
  }
  return problems
}
