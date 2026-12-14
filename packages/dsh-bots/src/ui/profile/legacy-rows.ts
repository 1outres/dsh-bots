import { isMap, isScalar, isSeq, parseDocument, type YAMLSeq } from "yaml"

const CURRENT_ROWS = [
  "vm",
  "discord",
  "connector-google",
  "connector-desktop",
  "web",
  "connector-browser",
  "vault-1password",
  "vault-bitwarden",
  "matrix",
  "connector-proton",
  "connector-outline",
  "connector-redmine",
  "connector-mcp",
] as const

const SCOPES = ["@1outres", "@loutres"] as const

export const LEGACY_ROW_NAMES: ReadonlyMap<string, string> = new Map([
  ["@1outres/dsh-bot-core", "@loutres/dsh-bot-core"],
  ["@1outres/dsh-bots", "@loutres/dsh-bots"],
  ...CURRENT_ROWS.flatMap((row) => [
    ...SCOPES.map((scope) => [`${scope}/dsh-bot-${row}`, `@loutres/dsh-bots/${row}`] as const),
    [`@1outres/dsh-bots/${row}`, `@loutres/dsh-bots/${row}`] as const,
  ]),
])

const JS_TAG = { tag: "tag:yaml.org,2002:js", resolve: (value: string) => value }

export interface LegacyRow {
  readonly id: string | undefined
  readonly from: string
  readonly to: string
  readonly config: Record<string, unknown> | undefined
}

export interface LegacyRename {
  readonly text: string
  readonly rows: readonly LegacyRow[]
}

function documentOf(text: string) {
  const document = parseDocument(text, { customTags: [JS_TAG] })
  const [error] = document.errors
  if (error !== undefined) throw error
  return document
}

function renameIn(items: YAMLSeq, rows: LegacyRow[], apply: boolean): void {
  for (const item of items.items) {
    if (!isMap(item)) continue
    const name = item.get("name", true)
    if (isScalar(name) && typeof name.value === "string") {
      const to = LEGACY_ROW_NAMES.get(name.value)
      if (to !== undefined) {
        const id = item.get("id")
        const config = item.get("config")
        rows.push({
          id: typeof id === "string" ? id : undefined,
          from: name.value,
          to,
          config: isMap(config) ? (config.toJSON() as Record<string, unknown>) : undefined,
        })
        if (apply) name.value = to
      }
    }
    const insert = item.get("insert", true)
    if (isSeq(insert)) renameIn(insert, rows, apply)
    const group = item.get("config", true)
    if (item.get("group") === true && isSeq(group)) renameIn(group, rows, apply)
  }
}

function legacyRowsOf(text: string, apply: boolean): LegacyRename {
  const document = documentOf(text)
  const rows: LegacyRow[] = []
  if (document.contents === null) return { text, rows }
  if (!isSeq(document.contents)) throw new Error("the profile patch is not a YAML sequence")
  renameIn(document.contents, rows, apply)
  return { text: apply && rows.length > 0 ? String(document) : text, rows }
}

export function renameLegacyRows(text: string): LegacyRename {
  return legacyRowsOf(text, true)
}

export function findLegacyRows(text: string): readonly LegacyRow[] {
  return legacyRowsOf(text, false).rows
}
