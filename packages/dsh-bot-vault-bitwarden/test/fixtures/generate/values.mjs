export const server = "https://vault.lab.local"

export const accounts = {
  pbkdf2: {
    dir: "pbkdf2",
    email: "pbkdf2@lab.test",
    password: "pBKDF2-fixture-pass-7Kq!",
    kdf: { algorithm: "pbkdf2", iterations: 600000 },
  },
  argon2id: {
    dir: "argon2id",
    email: "argon2id@lab.test",
    password: "aRGON2-fixture-pass-3Wz!",
    kdf: { algorithm: "argon2id", iterations: 3, memory: 64, parallelism: 4 },
  },
}

export const organization = {
  name: "Fixture Org",
  collection: "Fixture Collection",
}

export const itemValues = {
  loginBasic: {
    name: "Example login with two URIs",
    username: "alice@example.test",
    password: "correct horse battery staple",
    uris: ["https://example.test/login", "https://www.example.test/signin"],
  },
  totpRaw: {
    name: "Login with a raw TOTP seed",
    username: "raw-totp@example.test",
    password: "raw-totp-pass-1",
    uri: "https://totp-raw.example.test",
    totp: "jbsw y3dp ehpk 3pxp",
  },
  totpOtpAuth: {
    name: "Login with an otpauth URI",
    username: "otpauth@example.test",
    password: "otpauth-pass-1",
    uri: "https://totp-uri.example.test",
    totp: "otpauth://totp/Example:otpauth@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Example&algorithm=SHA256&digits=8&period=60",
  },
  totpSteam: {
    name: "Login with a Steam TOTP seed",
    username: "steam@example.test",
    password: "steam-pass-1",
    uri: "https://steam.example.test",
    totp: "steam://JBSWY3DPEHPK3PXP",
  },
  nonAscii: {
    name: "Login with a non-ASCII password",
    username: "wörd@example.test",
    password: 'pä$$ wörd"`§',
    uri: "https://non-ascii.example.test",
  },
  passkeyGuid: {
    name: "Login with a passkey (GUID credential)",
    username: "passkey-guid@example.test",
    password: "passkey-guid-pass-1",
    uri: "https://passkey.example.test",
  },
  passkeyB64: {
    name: "Login with a passkey (b64 credential)",
    username: "passkey-b64@example.test",
    password: "passkey-b64-pass-1",
    uri: "https://passkey.example.test",
  },
  reprompt: {
    name: "Login with master password reprompt",
    username: "reprompt@example.test",
    password: "reprompt-pass-1",
    uri: "https://reprompt.example.test",
  },
  trashed: {
    name: "Login deleted to the trash",
    username: "trashed@example.test",
    password: "trashed-pass-1",
    uri: "https://trashed.example.test",
  },
  note: {
    name: "Secure note fixture",
    notes: "A test note. Not a secret.",
  },
  card: {
    name: "Card fixture",
    cardholderName: "Test Holder",
    brand: "Visa",
    number: "4111111111111111",
    expMonth: "4",
    expYear: "2031",
    code: "123",
  },
  orgLogin: {
    name: "Organization login",
    username: "org-user@example.test",
    password: "org-pass-1",
    uri: "https://org.example.test",
    totp: "jbsw y3dp ehpk 3pxp",
  },
  argon2Login: {
    name: "Argon2id account login",
    username: "argon2-user@example.test",
    password: "argon2-item-pass-1",
    uri: "https://argon2.example.test",
  },
  argon2Totp: {
    name: "Argon2id account TOTP login",
    username: "argon2-totp@example.test",
    password: "argon2-totp-pass-1",
    uri: "https://argon2-totp.example.test",
    totp: "jbsw y3dp ehpk 3pxp",
  },
}

export const passkeys = {
  guid: {
    credentialId: "3f2b8c1d-9e4a-4b7c-8d2e-5a6f7b8c9d0e",
    userHandle: Buffer.from("fixture-user-guid").toString("base64url"),
    rpId: "passkey.example.test",
    counter: 7,
  },
  b64: {
    credentialId: `b64.${Buffer.from("fixture-credential-b64-32-bytes!!").toString("base64url")}`,
    userHandle: Buffer.from("fixture-user-b64").toString("base64url"),
    rpId: "passkey.example.test",
    counter: 11,
  },
}

export const legacyValues = {
  login: {
    name: "Legacy login without an item key",
    username: "legacy@example.test",
    password: "legacy-pass-1",
    uri: "https://legacy.example.test",
    totp: "jbsw y3dp ehpk 3pxp",
  },
  note: {
    name: "Legacy secure note without an item key",
    notes: "A test note without an item key.",
  },
}
