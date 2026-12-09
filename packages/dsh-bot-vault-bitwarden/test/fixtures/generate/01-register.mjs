import {
  deriveMasterKey,
  encryptType2,
  generateRsaKeyPair,
  generateUserKey,
  hashMasterPassword,
  stretchMasterKey,
} from "./support/crypto.mjs"
import { postJson } from "./support/http.mjs"
import { accounts, server } from "./values.mjs"

async function register(account) {
  const verification = await postJson(
    `${server}/identity/accounts/register/send-verification-email`,
    {
      email: account.email,
      name: `Fixture ${account.dir}`,
    },
  )
  if (verification.status !== 200) {
    throw new Error(
      `send-verification-email failed: ${verification.status} ${verification.text.slice(0, 300)}`,
    )
  }
  const emailVerificationToken = JSON.parse(verification.text)
  const masterKey = await deriveMasterKey(account.password, account.email, account.kdf)
  const masterPasswordHash = await hashMasterPassword(account.password, masterKey)
  const stretched = stretchMasterKey(masterKey)
  const userKey = generateUserKey()
  const userEnc = userKey.subarray(0, 32)
  const userMac = userKey.subarray(32)
  const rsa = generateRsaKeyPair()
  const payload = {
    email: account.email,
    name: `Fixture ${account.dir}`,
    masterPasswordHash,
    masterPasswordHint: null,
    key: encryptType2(userKey, stretched.enc, stretched.mac),
    keys: {
      publicKey: rsa.publicKey,
      encryptedPrivateKey: encryptType2(rsa.privateKeyDer, userEnc, userMac),
    },
    kdf: account.kdf.algorithm === "argon2id" ? 1 : 0,
    kdfIterations: account.kdf.iterations,
    kdfMemory: account.kdf.memory,
    kdfParallelism: account.kdf.parallelism,
    emailVerificationToken,
    referenceData: { id: 1, email: account.email, masterPasswordHint: null },
  }
  const finish = await postJson(`${server}/identity/accounts/register/finish`, payload)
  console.log(account.email, finish.status, finish.text.slice(0, 120))
}

for (const account of [accounts.pbkdf2, accounts.argon2id]) {
  await register(account)
}
