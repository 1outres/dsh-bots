import { readState } from "./state.mjs"

export function credentialFor(dir) {
  const credentials = readState().credentials?.[dir]
  if (!credentials) throw new Error(`no credentials for ${dir}; run 02-accounts.mjs first`)
  return credentials
}
