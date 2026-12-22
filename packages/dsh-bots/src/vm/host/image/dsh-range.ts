import semver from "semver"

export function isDshVersion(version: string): boolean {
  return semver.valid(version) === version
}

export function isDshRange(range: string): boolean {
  return range.trim() !== "" && semver.validRange(range) !== null
}

export function dshVersionIn(version: string, range: string): boolean {
  return isDshRange(range) && semver.satisfies(version, range, { includePrerelease: true })
}
