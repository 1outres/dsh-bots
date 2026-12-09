import { bw, bwJson, encodeItem, openSession } from "./support/bw.mjs"
import { credentialFor } from "./support/credentials.mjs"
import { baseItem, loginItem, makePasskey } from "./support/items.mjs"
import { readState, writeState } from "./support/state.mjs"
import { accounts, itemValues, passkeys, server } from "./values.mjs"

const state = readState()
const org = state.organization
if (!org) throw new Error("run 03-org.mjs first")

async function create(env, item) {
  return bwJson(["create", "item", encodeItem(item)], { env })
}

async function run(account) {
  const { clientId, clientSecret } = credentialFor(account.dir)
  const session = await openSession({
    server,
    clientId,
    clientSecret,
    masterPassword: account.password,
  })
  const env = { BW_SESSION: session }
  const created = {}
  const add = async (key, item) => {
    const result = await create(env, item)
    created[key] = result.id
    return result
  }

  if (account.dir === "pbkdf2") {
    await add("loginBasic", loginItem(itemValues.loginBasic))
    await add("totpRaw", loginItem(itemValues.totpRaw))
    await add("totpOtpAuth", loginItem(itemValues.totpOtpAuth))
    await add("totpSteam", loginItem(itemValues.totpSteam))
    await add("nonAscii", loginItem(itemValues.nonAscii))
    await add(
      "passkeyGuid",
      loginItem(itemValues.passkeyGuid, {
        fido2Credentials: [
          makePasskey(passkeys.guid.credentialId, {
            rpId: passkeys.guid.rpId,
            userHandle: passkeys.guid.userHandle,
            counter: passkeys.guid.counter,
            userName: itemValues.passkeyGuid.username,
          }),
        ],
      }),
    )
    await add(
      "passkeyB64",
      loginItem(itemValues.passkeyB64, {
        fido2Credentials: [
          makePasskey(passkeys.b64.credentialId, {
            rpId: passkeys.b64.rpId,
            userHandle: passkeys.b64.userHandle,
            counter: passkeys.b64.counter,
            userName: itemValues.passkeyB64.username,
          }),
        ],
      }),
    )
    await add("reprompt", loginItem(itemValues.reprompt, { reprompt: 1 }))
    const trashed = await add("trashed", loginItem(itemValues.trashed))
    await bw(["delete", "item", trashed.id], { env })
    const note = baseItem({ type: 2, name: itemValues.note.name, notes: itemValues.note.notes })
    note.secureNote = { type: 0 }
    await add("note", note)
    const card = baseItem({ type: 3, name: itemValues.card.name })
    card.card = {
      cardholderName: itemValues.card.cardholderName,
      brand: itemValues.card.brand,
      number: itemValues.card.number,
      expMonth: itemValues.card.expMonth,
      expYear: itemValues.card.expYear,
      code: itemValues.card.code,
    }
    await add("card", card)
    await add(
      "orgLogin",
      loginItem(itemValues.orgLogin, {
        organizationId: org.id,
        collectionIds: [org.collectionId],
      }),
    )
  } else {
    await add("argon2Login", loginItem(itemValues.argon2Login))
    await add("argon2Totp", loginItem(itemValues.argon2Totp))
  }

  state.items = { ...(state.items ?? {}), [account.dir]: created }
  writeState(state)
  console.log(account.dir, JSON.stringify(created))
}

await run(accounts.pbkdf2)
await run(accounts.argon2id)
