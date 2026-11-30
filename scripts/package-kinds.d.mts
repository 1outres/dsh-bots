export type PackageKind = "plugin" | "library"

export const LIBRARY_DIRECTORIES: readonly string[]
export const LIBRARY_ENTRY: string
export const LIBRARY_ENTRIES_DIRECTORY: string
export function packageKind(directoryName: string): PackageKind
export function buildEntryProblems(directoryName: string, entries: readonly string[]): string[]
