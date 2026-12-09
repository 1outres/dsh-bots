import { decryptAesCbc, IntegrityError } from "./aes-cbc"
import { parseAesCbcEncString } from "./enc-string"
import { deriveMasterKey, type KdfConfig, stretchMasterKey } from "./kdf"

export const WRONG_MASTER_PASSWORD = "the master password is not correct"

export async function checkMasterPassword(
  config: KdfConfig,
  email: string,
  password: Uint8Array,
  userKey: string,
): Promise<Uint8Array> {
  const masterKey = await deriveMasterKey(config, email, password)
  const stretched = stretchMasterKey(masterKey)
  let opened: Uint8Array
  try {
    opened = decryptAesCbc(parseAesCbcEncString(userKey), stretched)
  } catch (error) {
    if (!(error instanceof IntegrityError)) throw error
    masterKey.fill(0)
    throw new Error(WRONG_MASTER_PASSWORD)
  } finally {
    stretched.fill(0)
  }
  if (opened.length !== 64) {
    opened.fill(0)
    masterKey.fill(0)
    throw new Error(WRONG_MASTER_PASSWORD)
  }
  opened.fill(0)
  return masterKey
}
