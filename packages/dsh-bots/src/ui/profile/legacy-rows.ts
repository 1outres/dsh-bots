import { isMap, isScalar, isSeq, parseDocument, type YAMLMap, type YAMLSeq } from "yaml"

const CURRENT_ROWS = [
  "vm",
  "discord",
  "connector-desktop",
  "web",
  "connector-browser",
  "vault-1password",
  "vault-bitwarden",
  "matrix",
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

const LEGACY_CONNECTOR_ROWS: ReadonlyMap<string, readonly string[]> = new Map([
  [
    "bot-connector-google",
    ["connector-google", "connector-gmail", "connector-gcal", "connector-gdrive"],
  ],
  ["bot-connector-outline", ["connector-outline-provider", "connector-outline"]],
  ["bot-connector-redmine", ["connector-redmine-provider", "connector-redmine"]],
  ["bot-connector-proton", ["connector-proton-provider", "connector-proton"]],
  ["bot-connector-mcp", []],
])

const LEGACY_CONNECTOR_NAMES: ReadonlyMap<string, string> = new Map(
  ["google", "outline", "redmine", "proton", "mcp"].flatMap((row) => {
    const id = `bot-connector-${row}`
    return [
      [`@1outres/dsh-bot-connector-${row}`, id] as const,
      [`@loutres/dsh-bot-connector-${row}`, id] as const,
      [`@1outres/dsh-bots/connector-${row}`, id] as const,
      [`@loutres/dsh-bots/connector-${row}`, id] as const,
    ]
  }),
)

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

export interface LegacyDisabledCopy {
  readonly from: string
  readonly to: readonly string[]
}

export interface LegacyDisabled {
  readonly text: string
  readonly copied: readonly LegacyDisabledCopy[]
}

function documentOf(text: string) {
  const document = parseDocument(text, { customTags: [JS_TAG] })
  const [error] = document.errors
  if (error !== undefined) throw error
  return document
}

function eachRow(items: YAMLSeq, visit: (item: YAMLMap) => void): void {
  for (const item of items.items) {
    if (!isMap(item)) continue
    visit(item)
    const insert = item.get("insert", true)
    if (isSeq(insert)) eachRow(insert, visit)
    const group = item.get("config", true)
    if (item.get("group") === true && isSeq(group)) eachRow(group, visit)
  }
}

function renameIn(items: YAMLSeq, rows: LegacyRow[], apply: boolean): void {
  eachRow(items, (item) => {
    const name = item.get("name", true)
    if (!isScalar(name) || typeof name.value !== "string") return
    const to = LEGACY_ROW_NAMES.get(name.value)
    if (to === undefined) return
    const id = item.get("id")
    const config = item.get("config")
    rows.push({
      id: typeof id === "string" ? id : undefined,
      from: name.value,
      to,
      config: isMap(config) ? (config.toJSON() as Record<string, unknown>) : undefined,
    })
    if (apply) name.value = to
  })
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

export function copyLegacyConnectorDisabled(text: string): LegacyDisabled {
  const document = documentOf(text)
  if (document.contents === null) return { text, copied: [] }
  if (!isSeq(document.contents)) throw new Error("the profile patch is not a YAML sequence")
  const oldRows: { readonly from: string; readonly to: readonly string[] }[] = []
  eachRow(document.contents, (item) => {
    const id = item.get("id")
    const name = item.get("name", true)
    let oldId: string | undefined
    if (typeof id === "string" && LEGACY_CONNECTOR_ROWS.has(id)) {
      oldId = id
    } else if (isScalar(name) && typeof name.value === "string") {
      oldId = LEGACY_CONNECTOR_NAMES.get(name.value)
    }
    if (oldId === undefined) return
    if (item.get("disabled") !== true) return
    item.delete("disabled")
    oldRows.push({ from: oldId, to: LEGACY_CONNECTOR_ROWS.get(oldId) ?? [] })
  })
  if (oldRows.length === 0) return { text, copied: [] }
  const targetIds = [...new Set(oldRows.flatMap((row) => row.to))]
  const existing = new Map<string, YAMLMap[]>()
  eachRow(document.contents, (item) => {
    const id = item.get("id")
    if (typeof id !== "string" || !targetIds.includes(id)) return
    const list = existing.get(id) ?? []
    list.push(item)
    existing.set(id, list)
  })
  for (const target of targetIds) {
    const nodes = existing.get(target)
    if (nodes !== undefined && nodes.length > 0) {
      for (const node of nodes) node.set("disabled", true)
    } else {
      document.add(document.createNode({ id: target, disabled: true }))
    }
  }
  return {
    text: String(document),
    copied: oldRows.map((row) => ({ from: row.from, to: row.to })),
  }
}
