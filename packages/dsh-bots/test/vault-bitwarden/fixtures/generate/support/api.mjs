import { server } from "../values.mjs"
import { deriveMasterKey, hashMasterPassword } from "./crypto.mjs"
import { expectOk, formBody, getJson, postJson, request } from "./http.mjs"

export const clientHeaders = {
  "content-type": "application/x-www-form-urlencoded; charset=utf-8",
  accept: "application/json",
  "device-type": "25",
  "bitwarden-client-name": "cli",
  "bitwarden-client-version": "2026.11.1",
}

export async function passwordLogin(account, deviceIdentifier, deviceName) {
  const masterKey = await deriveMasterKey(account.password, account.email, account.kdf)
  const masterPasswordHash = await hashMasterPassword(account.password, masterKey)
  const response = await request({
    method: "POST",
    url: `${server}/identity/connect/token`,
    headers: clientHeaders,
    body: formBody({
      grant_type: "password",
      username: account.email,
      password: masterPasswordHash,
      scope: "api offline_access",
      client_id: "cli",
      deviceType: 25,
      deviceIdentifier,
      deviceName,
    }),
  })
  const token = expectOk(response, "password login")
  return { token, deviceIdentifier, masterPasswordHash }
}

export async function apiKeyLogin({ clientId, clientSecret, deviceIdentifier, deviceName }) {
  const response = await request({
    method: "POST",
    url: `${server}/identity/connect/token`,
    headers: clientHeaders,
    body: formBody({
      grant_type: "client_credentials",
      scope: "api",
      client_id: clientId,
      client_secret: clientSecret,
      deviceType: 25,
      deviceIdentifier,
      deviceName,
    }),
  })
  return expectOk(response, "api key login")
}

export async function profile(accessToken) {
  const response = await getJson(`${server}/api/accounts/profile`, {
    authorization: `Bearer ${accessToken}`,
    "device-type": "25",
    "bitwarden-client-name": "cli",
    "bitwarden-client-version": "2026.11.1",
  })
  return expectOk(response, "profile")
}

export async function revealApiKey(accessToken, masterPasswordHash) {
  const response = await postJson(
    `${server}/api/accounts/api-key`,
    { masterPasswordHash },
    { authorization: `Bearer ${accessToken}`, "device-type": "25" },
  )
  return expectOk(response, "api key")
}
