import type { EntryKind } from "./package-kinds.mjs"

export interface SourceEntry {
  readonly folder: string
  readonly source: string
  readonly path: string
}

export interface EntryPoint {
  readonly in: string
  readonly out: string
}

export function sourceEntries(unitDir: string): SourceEntry[]
export function scriptName(entry: SourceEntry): string
export function isScript(entry: SourceEntry): boolean
export function isClient(entry: SourceEntry): boolean
export function claimOutputs(unit: string, entries: readonly SourceEntry[]): void
export function validatedEntries(
  unit: string,
  kind: EntryKind,
  entries: SourceEntry[],
): SourceEntry[]
export function rowEntries(root: string, row: string): SourceEntry[]
export function rowsHostEntryPoints(root: string): EntryPoint[]
