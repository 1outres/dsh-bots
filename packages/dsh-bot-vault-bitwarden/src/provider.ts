import type { BotVaultProvider, SecretBytes, VaultSetup } from "@loutres/dsh-bot-core"
import type { Transport } from "./server/transport"
import { serverEndpoints } from "./server/urls"
import { createBitwardenSession } from "./session"
import { isUuid } from "./vault/ids"

export const BITWARDEN_PROVIDER_ID = "bitwarden"
export const GUIDE_URL = "https://github.com/1outres/dsh-bots/blob/main/docs/bitwarden.md"

export const SERVER_KEY = "server"
export const CLIENT_ID_KEY = "client_id"
export const CLIENT_SECRET_KEY = "client_secret"
export const MASTER_PASSWORD_KEY = "master_password"

export interface BitwardenProviderOptions {
  readonly transport: Transport
  secret(bytes: Uint8Array): SecretBytes
  now(): number
}

const wipeSetup = (setup: VaultSetup): void => {
  for (const secret of Object.values(setup.secrets)) secret.wipe()
}

const personalClientId = (value: string): boolean =>
  value.startsWith("user.") && isUuid(value.slice("user.".length))

const secretBytesOf = async (secret: SecretBytes, missing: string): Promise<Uint8Array> => {
  const bytes = await secret.use((value) => Uint8Array.from(value))
  if (bytes.length === 0) throw new Error(missing)
  return bytes
}

export function bitwardenProvider(options: BitwardenProviderOptions): BotVaultProvider {
  return {
    id: BITWARDEN_PROVIDER_ID,
    name: "Bitwarden / Vaultwarden",
    guide: GUIDE_URL,
    setup: [
      {
        key: SERVER_KEY,
        label: { en: "Server URL", ja: "サーバーの URL" },
        kind: "url",
        required: true,
        help: {
          en: "https://vault.bitwarden.com, https://vault.bitwarden.eu, or the URL of your own Vaultwarden or Bitwarden server.",
          ja: "https://vault.bitwarden.com、https://vault.bitwarden.eu、または自前の Vaultwarden / Bitwarden サーバーの URL。",
        },
      },
      {
        key: CLIENT_ID_KEY,
        label: { en: "Personal API key client_id", ja: "個人 API キーの client_id" },
        kind: "text",
        required: true,
        help: {
          en: "The client_id of the bot account's personal API key (user.<uuid>). An organization API key cannot open the vault.",
          ja: "ボット用アカウントの個人 API キーの client_id（user.<uuid>）。組織の API キーでは保管庫を復号できません。",
        },
      },
      {
        key: CLIENT_SECRET_KEY,
        label: { en: "Personal API key client_secret", ja: "個人 API キーの client_secret" },
        kind: "secret",
        required: true,
      },
      {
        key: MASTER_PASSWORD_KEY,
        label: { en: "Master password", ja: "マスターパスワード" },
        kind: "secret",
        required: true,
        help: {
          en: "Used only on this machine to open the vault; it is never sent to the server.",
          ja: "保管庫を開くためだけにこのマシンで使い、サーバーへは送りません。",
        },
      },
    ],
    kinds: ["password", "otp", "passkey"],
    async open(setup, signal) {
      try {
        const serverValue = setup.text[SERVER_KEY]
        if (serverValue === undefined || serverValue === "") {
          throw new Error("the server URL is missing")
        }
        const clientId = setup.text[CLIENT_ID_KEY]
        if (clientId === undefined || !personalClientId(clientId)) {
          throw new Error("the client id must be a personal API key (user.<uuid>)")
        }
        const clientSecret = setup.secrets[CLIENT_SECRET_KEY]
        if (clientSecret === undefined) throw new Error("the client secret is missing")
        const masterPassword = setup.secrets[MASTER_PASSWORD_KEY]
        if (masterPassword === undefined) throw new Error("the master password is missing")
        const server = serverEndpoints(serverValue)
        const secretBytes = await secretBytesOf(clientSecret, "the client secret is empty")
        let passwordBytes: Uint8Array
        try {
          passwordBytes = await secretBytesOf(masterPassword, "the master password is empty")
        } catch (error) {
          secretBytes.fill(0)
          throw error
        }
        const session = createBitwardenSession({
          server,
          clientId,
          clientSecret: secretBytes,
          masterPassword: passwordBytes,
          transport: options.transport,
          secret: options.secret,
          now: options.now,
        })
        try {
          await session.open(signal)
        } catch (error) {
          await session.close()
          throw error
        }
        return session
      } finally {
        wipeSetup(setup)
      }
    },
  }
}
