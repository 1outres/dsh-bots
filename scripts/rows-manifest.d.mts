export interface PatchRow {
  readonly id: string
  readonly name: string
}

export const ROW_RESOURCES_DIRECTORY: string
export function expectedRowsExports(root: string): Record<string, string>
export function expectedPatchRows(root: string): PatchRow[]
