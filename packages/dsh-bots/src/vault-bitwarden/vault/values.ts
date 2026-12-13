import { decryptAesCbc } from "../crypto/aes-cbc"
import { parseAesCbcEncString } from "../crypto/enc-string"
import { otpCode, parseOtp } from "../otp/totp"
import type { CipherRecord, LoginRecord } from "./read"

const NO_PASSWORD = "this login has no password"
const NO_OTP = "this login has no one-time code"

function passwordOf(login: LoginRecord | undefined): string {
  if (login?.password === undefined) throw new Error(NO_PASSWORD)
  return login.password
}

export function passwordValue(cipher: CipherRecord, key: Uint8Array): Uint8Array {
  return decryptAesCbc(parseAesCbcEncString(passwordOf(cipher.login)), key)
}

export function totpValue(cipher: CipherRecord, key: Uint8Array, nowMs: number): Uint8Array {
  const encrypted = cipher.login?.totp
  if (encrypted === undefined) throw new Error(NO_OTP)
  const seed = decryptAesCbc(parseAesCbcEncString(encrypted), key)
  try {
    const parameters = parseOtp(seed)
    try {
      return otpCode(parameters, nowMs)
    } finally {
      parameters.secret.fill(0)
    }
  } finally {
    seed.fill(0)
  }
}
