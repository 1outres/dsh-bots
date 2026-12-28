import {
  copyLegacyConnectorDisabled,
  findLegacyRows,
  type LegacyDisabledCopy,
  type LegacyRow,
  renameLegacyRows,
} from "./legacy-rows"

export interface PatchWriter {
  readonly patchPath: string
  read(path: string): Promise<string | undefined>
  write(path: string, text: string): Promise<void>
  exclusive(run: () => Promise<void>): Promise<void>
  reconcile(): Promise<void>
}

export interface RowEditor {
  copy(row: LegacyRow): Promise<boolean>
}

export interface UpgradeDeps {
  readonly writer: () => Promise<PatchWriter>
  readonly editor: RowEditor
  readonly read: (path: string) => Promise<string | undefined>
  readonly patchPath: string
  readonly now: () => number
  readonly info: (message: string) => void
  readonly warn: (message: string) => void
}

export type UpgradeOutcome =
  | { readonly kind: "none" }
  | {
      readonly kind: "renamed"
      readonly rows: readonly LegacyRow[]
      readonly disabled: readonly LegacyDisabledCopy[]
      readonly backup: string
    }
  | {
      readonly kind: "disabled"
      readonly disabled: readonly LegacyDisabledCopy[]
      readonly backup: string
    }
  | {
      readonly kind: "copied"
      readonly rows: readonly LegacyRow[]
      readonly copied: readonly LegacyRow[]
      readonly reason: string
    }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const backupPathOf = (patchPath: string, now: number) =>
  `${patchPath}.bak-${new Date(now)
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\.\d+Z$/, "Z")}`

const rowText = (row: LegacyRow) => `${row.id ?? "(no id)"}: ${row.from} -> ${row.to}`
const disabledText = (row: LegacyDisabledCopy) => `${row.from} -> ${row.to.join(", ")}`

async function rename(writer: PatchWriter, now: number): Promise<UpgradeOutcome> {
  let outcome: UpgradeOutcome = { kind: "none" }
  await writer.exclusive(async () => {
    const before = await writer.read(writer.patchPath)
    if (before === undefined) return
    const { text: renamed, rows } = renameLegacyRows(before)
    const { text, copied: disabled } = copyLegacyConnectorDisabled(renamed)
    if (rows.length === 0 && disabled.length === 0) return
    const backup = backupPathOf(writer.patchPath, now)
    await writer.write(backup, before)
    await writer.write(writer.patchPath, text)
    try {
      await writer.reconcile()
    } catch (error) {
      await writer.write(writer.patchPath, before)
      await writer.reconcile().catch(() => {})
      throw error
    }
    if (rows.length === 0) outcome = { kind: "disabled", disabled, backup }
    else outcome = { kind: "renamed", rows, disabled, backup }
  })
  return outcome
}

async function copy(deps: UpgradeDeps, reason: string): Promise<UpgradeOutcome> {
  const text = await deps.read(deps.patchPath)
  const rows = text === undefined ? [] : findLegacyRows(text)
  if (rows.length === 0) return { kind: "none" }
  const copied: LegacyRow[] = []
  for (const row of rows) {
    if (row.config === undefined) continue
    try {
      if (await deps.editor.copy(row)) copied.push(row)
    } catch (error) {
      deps.warn(`dsh-bots: could not copy the settings of ${rowText(row)}: ${messageOf(error)}`)
    }
  }
  return { kind: "copied", rows, copied, reason }
}

export async function upgradeLegacyRows(deps: UpgradeDeps): Promise<UpgradeOutcome> {
  let outcome: UpgradeOutcome
  try {
    outcome = await rename(await deps.writer(), deps.now())
  } catch (error) {
    outcome = await copy(deps, messageOf(error))
  }
  report(deps, outcome)
  return outcome
}

function report(deps: UpgradeDeps, outcome: UpgradeOutcome): void {
  switch (outcome.kind) {
    case "none":
      return
    case "renamed":
      deps.info(
        `dsh-bots: renamed rows of an older dsh-bots in ${deps.patchPath} (${outcome.rows.map(rowText).join("; ")}${outcome.disabled.length === 0 ? "" : `; disabled ${outcome.disabled.map(disabledText).join("; ")}`}); the file before the change is ${outcome.backup}`,
      )
      return
    case "disabled":
      deps.info(
        `dsh-bots: turned off the new connector rows of ${deps.patchPath} because the old rows were off (${outcome.disabled.map(disabledText).join("; ")}); the file before the change is ${outcome.backup}`,
      )
      return
    case "copied":
      deps.warn(
        `dsh-bots: could not rename the rows of an older dsh-bots in ${deps.patchPath} (${outcome.reason}). Copied the settings of ${outcome.copied.map(rowText).join("; ") || "no row"} to the new rows. Remove these old rows from the file yourself: ${outcome.rows.map(rowText).join("; ")}`,
      )
      return
  }
}
