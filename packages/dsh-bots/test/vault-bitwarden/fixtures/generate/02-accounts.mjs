import { passwordLogin, profile, revealApiKey } from "./support/api.mjs"
import { readState, writeState } from "./support/state.mjs"
import { accounts } from "./values.mjs"

const state = readState()
state.accounts = state.accounts ?? {}
state.credentials = state.credentials ?? {}

for (const account of [accounts.pbkdf2, accounts.argon2id]) {
  const { token, masterPasswordHash } = await passwordLogin(
    account,
    "0f9a3f5c-2f0a-4b1c-9d6e-7a8b9c0d1e2f",
    "fixture device",
  )
  const me = await profile(token.access_token)
  const apiKey = await revealApiKey(token.access_token, masterPasswordHash)
  state.accounts[account.dir] = { id: me.id, email: me.email }
  state.credentials[account.dir] = {
    clientId: `user.${me.id}`,
    clientSecret: apiKey.apiKey,
  }
  console.log(account.dir, me.id, apiKey.apiKey)
}

writeState(state)
