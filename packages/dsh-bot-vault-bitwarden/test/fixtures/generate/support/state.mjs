import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
export const statePath = join(here, "..", "state.json")

export function readState() {
  if (!existsSync(statePath)) return {}
  return JSON.parse(readFileSync(statePath, "utf8"))
}

export function writeState(state) {
  writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n")
}
