export const DEFAULT_DRIVE_BYTES = 50 * 1024 * 1024

export const MAX_DRIVE_BYTES = 1024 * 1024 * 1024

export interface DriveLimits {
  readonly maxDownloadBytes: number
  readonly maxUploadBytes: number
}

export function driveLimitsOf(download: number, upload: number): DriveLimits {
  return {
    maxDownloadBytes: boundedBytes(download, "drive.maxDownloadBytes"),
    maxUploadBytes: boundedBytes(upload, "drive.maxUploadBytes"),
  }
}

function boundedBytes(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0 || value > MAX_DRIVE_BYTES) {
    throw new Error(`${name} must be a whole number of bytes from 1 to ${MAX_DRIVE_BYTES}`)
  }
  return value
}
