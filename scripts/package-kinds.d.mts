export type RowKind = "ui" | "plugin" | "library"
export type EntryKind = RowKind | "package"

export const SCOPE: string
export const CORE_DIRECTORY: string
export const CORE_PACKAGE: string
export const CORE_ROW_ID: string
export const ROWS_DIRECTORY: string
export const ROWS_PACKAGE: string
export const PACKAGE_DIRECTORIES: readonly string[]
export const PLATFORM_PACKAGES: readonly string[]
export const UI_ROW: string
export const LIBRARY_ROWS: readonly string[]
export const ROW_ID_PREFIX: string
export const ENTRY: string
export const CLIENT_ENTRY: string
export const LIBRARY_ENTRIES_DIRECTORY: string
export const PLUGIN_ENTRY_DIRECTORIES: readonly string[]
export function rowKind(row: string): RowKind
export function rowIdOf(row: string): string
export function rowNameOf(row: string): string
export function isPlatformRow(row: unknown): boolean
export function rowDirectoryNames(root: string): string[]
export function pluginRowNames(root: string): string[]
export function libraryRowNames(root: string): string[]
export function buildEntryProblems(
  unit: string,
  kind: EntryKind,
  entries: readonly string[],
): string[]
