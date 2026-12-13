import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { CORE_DIRECTORY, ROWS_DIRECTORY, SCOPE } from "../../scripts/package-kinds.mjs"
import { readManifest } from "./packages"

export const CORE_PACKAGE = `${SCOPE}/${CORE_DIRECTORY}`

export interface PluginUnit {
  readonly manifestDirectory: string
  readonly sourceDirectory: string
  readonly channelId: string
}

export function packageUnit(directory: string, channelId: string): PluginUnit {
  return { manifestDirectory: directory, sourceDirectory: join(directory, "src"), channelId }
}

export function rowUnit(root: string, row: string): PluginUnit {
  const manifestDirectory = join(root, "packages", ROWS_DIRECTORY)
  return { manifestDirectory, sourceDirectory: join(manifestDirectory, "src", row), channelId: row }
}

function sourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
    .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
    .sort()
}

const CORE_IMPORT = new RegExp(`from\\s+["']${CORE_PACKAGE.replace("/", "\\/")}(?:/[^"']*)?["']`)

export function coreDependencyProblems(unit: PluginUnit): string[] {
  const importers = sourceFiles(unit.sourceDirectory).filter((file) =>
    CORE_IMPORT.test(readFileSync(join(unit.sourceDirectory, file), "utf8")),
  )
  if (importers.length === 0) return []
  const problems: string[] = []
  const manifest = readManifest(unit.manifestDirectory)
  if (
    manifest.dependencies?.[CORE_PACKAGE] === undefined &&
    manifest.peerDependencies?.[CORE_PACKAGE] === undefined
  ) {
    problems.push(
      `${importers[0]} imports ${CORE_PACKAGE}, which neither dependencies nor peerDependencies lists`,
    )
  }
  const entry = join(unit.sourceDirectory, "index.ts")
  const source = existsSync(entry) ? readFileSync(entry, "utf8") : ""
  const inject = /export\s+const\s+inject\s*(?::[^=]+)?=\s*\[([^\]]*)\]/.exec(source)?.[1]
  if (inject === undefined) {
    problems.push("index.ts does not export const inject = [...]")
  } else if (!/["']bot["']|\bBOT_SERVICE\b/.test(inject)) {
    problems.push('index.ts inject does not list "bot"')
  }
  return problems
}

export function channelIdProblems(unit: PluginUnit): string[] {
  const literal = [
    /registerChannel\(\s*\{[^}]*?\bid\s*:\s*["'`]([^"'`$]+)["'`]/g,
    /:\s*BotChannel\s*=\s*\{[^}]*?\bid\s*:\s*["'`]([^"'`$]+)["'`]/g,
  ]
  const problems: string[] = []
  for (const file of sourceFiles(unit.sourceDirectory)) {
    const source = readFileSync(join(unit.sourceDirectory, file), "utf8")
    for (const pattern of literal) {
      for (const match of source.matchAll(pattern)) {
        if (match[1] !== unit.channelId) {
          problems.push(`${file} registers channel "${match[1]}"; expected "${unit.channelId}"`)
        }
      }
    }
  }
  return problems
}
