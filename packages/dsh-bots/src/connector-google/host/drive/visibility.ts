export type DriveVisibility = "private" | "shared"

export interface DriveVisibilityFields {
  readonly ownedByMe?: boolean | null
  readonly shared?: boolean | null
  readonly driveId?: string | null
}

function absent(value: string | null | undefined): boolean {
  return value === undefined || value === null || value === ""
}

export function visibilityOf(file: DriveVisibilityFields): DriveVisibility {
  if (file.ownedByMe !== true) return "shared"
  if (file.shared !== false) return "shared"
  if (!absent(file.driveId)) return "shared"
  return "private"
}

export function sharedReasonOf(file: DriveVisibilityFields): string {
  if (file.ownedByMe === false) return "another account owns it"
  if (file.ownedByMe !== true) return "Google Drive did not say who can see it"
  if (file.shared === true) return "other people can see it"
  if (file.shared !== false) return "Google Drive did not say who can see it"
  if (!absent(file.driveId)) return "it is in a shared drive"
  return "Google Drive did not say who can see it"
}
