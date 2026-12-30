import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "esbuild"
import { parse } from "yaml"
// @ts-expect-error
import { hostBuildOptions } from "../../scripts/build-options.mjs"
import {
  isPlatformRow,
  ROWS_DIRECTORY,
  rowIdOf,
  SCOPE,
  UI_ROW,
} from "../../scripts/package-kinds.mjs"
import {
  expectedPatchRows,
  expectedRowsExports,
  ROW_RESOURCES_DIRECTORY,
} from "../../scripts/rows-manifest.mjs"

export interface PackageManifest {
  name: string
  version: string
  description?: string
  keywords?: string[]
  license?: string
  main?: string
  type?: string
  repository?: { type?: string; url?: string; directory?: string }
  exports?: Record<string, string>
  files?: string[]
  scripts?: Record<string, string>
  engines?: Record<string, string>
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  dsh?: { bundle?: { patch?: string[] }; client?: { platform?: string; inject?: string[] } }
}

export interface DisplayLocale {
  meta?: { title?: unknown; description?: unknown }
  [key: string]: unknown
}

export const REPOSITORY_URL = "git+https://github.com/1outres/dsh-bots.git"
export const DISPLAY_LANGUAGES = ["en", "ja"] as const
export const ICON_SIZE = 64
export const MAX_ICON_BYTES = 256 * 1024
export const BUILD_SCRIPT = "node ../../scripts/build.mjs"
export const ROWS_LICENSE = "MIT AND GPL-3.0-or-later"
export const ROWS_FILES = [
  "lib",
  "src",
  ROW_RESOURCES_DIRECTORY,
  "cordis.patch.yml",
  "locale/*.json",
  "icon.svg",
]

const PROPER_NOUNS = new Set([
  "Android",
  "DSH",
  "Discord",
  "Slack",
  "Telegram",
  "X",
  "Drive",
  "Bitwarden",
  "Vaultwarden",
])
const PROPER_NAMES = ["Proton Mail"]

export function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T
}

export function readManifest(directory: string): PackageManifest {
  return readJson<PackageManifest>(join(directory, "package.json"))
}

export function rowSourceDirectory(root: string, row: string): string {
  return join(root, "packages", ROWS_DIRECTORY, "src", row)
}

export function rowResourceDirectory(root: string, row: string): string {
  return join(root, "packages", ROWS_DIRECTORY, ROW_RESOURCES_DIRECTORY, row)
}

export function readLocale(directory: string, language: string): DisplayLocale | undefined {
  const path = join(directory, "locale", `${language}.json`)
  return existsSync(path) ? readJson<DisplayLocale>(path) : undefined
}

function sortedKeys(record: object): string[] {
  return Object.keys(record).sort()
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0
}

function missingFrom(list: readonly string[] | undefined, required: readonly string[]): string[] {
  return required.filter((entry) => !(list ?? []).includes(entry))
}

export function commonManifestProblems(
  directory: string,
  directoryName: string,
  reference: PackageManifest,
  license = "MIT",
): string[] {
  const manifest = readManifest(directory)
  const problems: string[] = []
  if (manifest.name !== `${SCOPE}/${directoryName}`) problems.push(`name is ${manifest.name}`)
  if (manifest.version !== reference.version) problems.push(`version ${manifest.version} differs`)
  if (manifest.type !== "module") problems.push("type is not module")
  if (manifest.license !== license) problems.push(`license is not ${license}`)
  if (!existsSync(join(directory, "LICENSE"))) problems.push("LICENSE file is missing")
  if (manifest.repository?.url !== REPOSITORY_URL) problems.push("repository url differs")
  if (manifest.repository?.directory !== `packages/${directoryName}`) {
    problems.push("repository directory differs")
  }
  if (JSON.stringify(manifest.engines) !== JSON.stringify(reference.engines)) {
    problems.push("engines differ")
  }
  if (manifest.exports?.["./package.json"] !== "./package.json") {
    problems.push("exports lacks ./package.json")
  }
  if (manifest.scripts?.prepublishOnly !== BUILD_SCRIPT) problems.push("prepublishOnly differs")
  if (JSON.stringify(manifest.dsh?.bundle?.patch) !== JSON.stringify(["./cordis.patch.yml"])) {
    problems.push("dsh.bundle.patch is not [./cordis.patch.yml]")
  }
  if (manifest.exports?.["./locale/*.json"] !== "./locale/*.json") {
    problems.push("exports lacks ./locale/*.json")
  }
  if (manifest.exports?.["./icon"] !== "./icon.svg") problems.push("exports lacks ./icon")
  if (manifest.exports?.["."] === undefined) problems.push("exports lacks .")
  const hasClient = manifest.exports?.["./client"] !== undefined
  if (hasClient !== (manifest.dsh?.client !== undefined)) {
    problems.push("exports ./client and dsh.client must come together")
  }
  if (hasClient && manifest.exports?.["./client"] !== "./lib/client.js") {
    problems.push("exports ./client is not ./lib/client.js")
  }
  if (manifest.peerDependencies?.["@deepseek-ai/cordis"] === undefined) {
    problems.push("peerDependencies lacks @deepseek-ai/cordis")
  }
  for (const keyword of missingFrom(manifest.keywords, ["dsh", "dsh-plugin", "deepseek-harness"])) {
    problems.push(`keywords lack ${keyword}`)
  }
  for (const file of missingFrom(manifest.files, [
    "lib",
    "cordis.patch.yml",
    "locale/*.json",
    "icon.svg",
  ])) {
    problems.push(`files lacks ${file}`)
  }
  return problems
}

export function corePatchProblems(directory: string, rowId: string): string[] {
  const manifest = readManifest(directory)
  const rows = patchRows(directory)
  const own = rows.filter((row) => !isPlatformRow(row))
  const platform = rows.filter(isPlatformRow)
  const platformFirst = rows.slice(0, platform.length).every(isPlatformRow)
  const problems: string[] = []
  if (JSON.stringify(own) !== JSON.stringify([{ id: rowId, name: manifest.name }])) {
    problems.push(`cordis.patch.yml inserts ${JSON.stringify(own)}, not only its own row ${rowId}`)
  }
  if (!platformFirst) problems.push("cordis.patch.yml puts platform rows after its own row")
  return problems
}

export function patchRows(directory: string): unknown[] {
  const patch = parse(readFileSync(join(directory, "cordis.patch.yml"), "utf8")) as unknown
  if (!Array.isArray(patch) || patch.length !== 1) return []
  const insert = (patch[0] as { insert?: unknown }).insert
  return Array.isArray(insert) ? insert : []
}

export function rowsManifestProblems(root: string): string[] {
  const directory = join(root, "packages", ROWS_DIRECTORY)
  const manifest = readManifest(directory)
  const problems: string[] = []
  const expected = expectedRowsExports(root)
  if (JSON.stringify(manifest.exports) !== JSON.stringify(expected)) {
    const missing = Object.keys(expected).filter((key) => manifest.exports?.[key] !== expected[key])
    const extra = Object.keys(manifest.exports ?? {}).filter((key) => expected[key] === undefined)
    problems.push(
      `exports differ from the source tree (missing or wrong: ${missing.join(", ") || "none"}; extra: ${extra.join(", ") || "none"}; or out of order)`,
    )
  }
  if (manifest.main !== "lib/ui/index.js") problems.push("main is not lib/ui/index.js")
  if (JSON.stringify(manifest.files) !== JSON.stringify(ROWS_FILES)) {
    problems.push(`files is not ${ROWS_FILES.join(", ")}`)
  }
  for (const keyword of missingFrom(manifest.keywords, ["dsh-bundle"])) {
    problems.push(`keywords lack ${keyword}`)
  }
  const rows = patchRows(directory) as { id?: unknown; name?: unknown }[]
  const want = expectedPatchRows(root)
  const key = (row: { id?: unknown; name?: unknown }) => `${String(row.id)} ${String(row.name)}`
  const platform = rows.filter(isPlatformRow)
  const own = rows.filter((row) => !isPlatformRow(row))
  if (rows.slice(0, platform.length).some((row) => !isPlatformRow(row))) {
    problems.push("cordis.patch.yml puts platform rows after its own rows")
  }
  const have = own.map(key)
  if (JSON.stringify([...have].sort()) !== JSON.stringify(want.map(key).sort())) {
    problems.push(
      `cordis.patch.yml inserts ${have.join(", ")}; expected ${want.map(key).join(", ")}`,
    )
  }
  if (have[0] !== key({ id: rowIdOf(UI_ROW), name: manifest.name })) {
    problems.push("cordis.patch.yml does not insert the UI row first")
  }
  return problems
}
const PLUGIN_ENTRY_NAMES = ["apply", "inject", "name", "Config", "reusable", "usage", "filter"]

export async function libraryEntryProblems(directory: string): Promise<string[]> {
  const entriesDirectory = join(directory, "entries")
  const entries = [
    "index.ts",
    ...(existsSync(entriesDirectory)
      ? readdirSync(entriesDirectory)
          .filter((file) => file.endsWith(".ts"))
          .sort()
          .map((file) => `entries/${file}`)
      : []),
  ]
  const problems: string[] = []
  for (const entry of entries) {
    const result = await build({
      ...hostBuildOptions(join(directory, entry), "out.js"),
      write: false,
      metafile: true,
      logLevel: "silent",
    })
    const exported = Object.values(result.metafile?.outputs ?? {}).flatMap(
      (output) => output.exports,
    )
    for (const name of PLUGIN_ENTRY_NAMES.filter((item) => exported.includes(item))) {
      problems.push(`${entry} exports the plugin entry ${name}`)
    }
  }
  return problems
}

export const LIB_ENTRY_DIRECTORIES = ["modules", "plugins", "standalone", "worker"] as const

export function entryExportProblems(directory: string, manifest: PackageManifest): string[] {
  const problems: string[] = []
  const sources = new Set<string>()
  const outputs = new Map<string, string>([
    ["index", "src/index.ts"],
    ["client", "src/client/"],
  ])
  for (const folder of LIB_ENTRY_DIRECTORIES) {
    const path = join(directory, "src", folder)
    if (!existsSync(path)) continue
    for (const file of readdirSync(path).filter((name) => name.endsWith(".ts"))) {
      const name = file.slice(0, -".ts".length)
      const previous = outputs.get(name)
      if (previous !== undefined) {
        problems.push(`src/${folder}/${file} and ${previous} both build to lib/${name}.js`)
      }
      outputs.set(name, `src/${folder}/${file}`)
      sources.add(name)
      if (
        (folder === "modules" || folder === "plugins") &&
        manifest.exports?.[`./${name}`] !== `./lib/${name}.js`
      ) {
        problems.push(`exports ./${name} is not ./lib/${name}.js`)
      }
    }
  }
  for (const [key, target] of Object.entries(manifest.exports ?? {})) {
    if (key === "." || key === "./client") continue
    const built = /^\.\/lib\/([^/]+)\.js$/.exec(target)?.[1]
    if (built !== undefined && !sources.has(built)) problems.push(`exports ${key} has no source`)
  }
  return problems
}

export function displayResourceProblems(directory: string): string[] {
  const problems: string[] = []
  const locales = DISPLAY_LANGUAGES.map(
    (language) => [language, readLocale(directory, language)] as const,
  )
  for (const [language, locale] of locales) {
    if (locale === undefined) {
      problems.push(`locale/${language}.json is missing`)
      continue
    }
    if (!nonEmpty(locale.meta?.title)) problems.push(`locale/${language}.json lacks meta.title`)
    if (!nonEmpty(locale.meta?.description)) {
      problems.push(`locale/${language}.json lacks meta.description`)
    }
  }
  const [, english] = locales[0]
  for (const [language, locale] of locales.slice(1)) {
    if (english === undefined || locale === undefined) continue
    if (JSON.stringify(sortedKeys(locale)) !== JSON.stringify(sortedKeys(english))) {
      problems.push(`locale/${language}.json keys differ from en`)
    }
  }
  problems.push(...iconProblems(directory, english?.meta?.title))
  return problems
}

function iconProblems(directory: string, title: unknown): string[] {
  const path = join(directory, "icon.svg")
  if (!existsSync(path)) return ["icon.svg is missing"]
  const problems: string[] = []
  if (statSync(path).size > MAX_ICON_BYTES) problems.push("icon.svg exceeds 256 KiB")
  const svg = readFileSync(path, "utf8")
  const open = /^<svg\b[^>]*>/.exec(svg.trimStart())?.[0]
  if (open === undefined) return [...problems, "icon.svg does not start with <svg>"]
  for (const attribute of [
    'xmlns="http://www.w3.org/2000/svg"',
    `width="${ICON_SIZE}"`,
    `height="${ICON_SIZE}"`,
    `viewBox="0 0 ${ICON_SIZE} ${ICON_SIZE}"`,
    'role="img"',
  ]) {
    if (!open.includes(attribute)) problems.push(`icon.svg <svg> lacks ${attribute}`)
  }
  if (!svg.trimEnd().endsWith("</svg>")) problems.push("icon.svg does not end with </svg>")
  if (tileColorOf(svg) === undefined) problems.push("icon.svg has no background tile")
  const iconTitle = /<title\b[^>]*>([^<]*)<\/title>/.exec(svg)?.[1]
  if (iconTitle !== title) problems.push(`icon.svg title "${iconTitle}" differs from "${title}"`)
  return problems
}

export function tileColorOf(svg: string): string | undefined {
  return /<rect x="2" y="2" width="60" height="60" rx="14" fill="(#[0-9A-Fa-f]{6})"\s*\/>/.exec(
    svg,
  )?.[1]
}

export function descriptionProblems(manifest: PackageManifest): string[] {
  if (!nonEmpty(manifest.description) || manifest.description.includes("TODO")) {
    return ["package.json description is a placeholder"]
  }
  return manifest.description.includes("DeepSeek Harness")
    ? []
    : ["package.json description does not name DeepSeek Harness"]
}

export function displayTextProblems(directory: string): string[] {
  const problems: string[] = []
  const english = readLocale(directory, "en")
  const japanese = readLocale(directory, "ja")
  for (const text of [
    english?.meta?.title,
    english?.meta?.description,
    japanese?.meta?.description,
  ]) {
    if (typeof text === "string" && text.includes("TODO"))
      problems.push(`placeholder text: ${text}`)
  }
  const title = english?.meta?.title
  if (typeof title === "string") {
    const capitalized = PROPER_NAMES.reduce((text, name) => text.replaceAll(name, "name"), title)
      .split(" ")
      .slice(1)
      .filter((word) => /^[A-Z][a-z]/.test(word) && !PROPER_NOUNS.has(word))
    if (capitalized.length > 0) problems.push(`title is not sentence case: ${title}`)
  }
  if (japanese !== undefined && /\bSession\b/.test(JSON.stringify(japanese))) {
    problems.push("ja text writes Session instead of セッション")
  }
  return problems
}

export async function clientDictionaryProblems(clientDirectory: string): Promise<string[]> {
  const path = join(clientDirectory, "i18n.ts")
  if (!existsSync(path)) return []
  const dictionaries = (await import(pathToFileURL(path).href)) as Record<string, unknown>
  const problems: string[] = []
  for (const language of DISPLAY_LANGUAGES) {
    if (typeof dictionaries[language] !== "object")
      problems.push(`i18n.ts does not export ${language}`)
  }
  const english = dictionaries.en
  const japanese = dictionaries.ja
  if (
    typeof english === "object" &&
    english !== null &&
    typeof japanese === "object" &&
    japanese !== null
  ) {
    if (JSON.stringify(sortedKeys(japanese)) !== JSON.stringify(sortedKeys(english))) {
      problems.push("i18n.ts ja keys differ from en")
    }
    if (/\bSession\b/.test(JSON.stringify(japanese))) {
      problems.push("i18n.ts ja writes Session instead of セッション")
    }
  }
  return problems
}

export function colorDistance(left: string, right: string): number {
  const channels = (color: string) =>
    [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16))
  const [a, b] = [channels(left), channels(right)]
  return Math.hypot(...a.map((value, index) => value - (b[index] ?? 0)))
}
