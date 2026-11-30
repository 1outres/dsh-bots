import { createMessage, readKey, readSignature, verify } from "openpgp"
import type { SigningKey } from "./release"

export class BridgeSignatureError extends Error {
  override readonly name = "BridgeSignatureError"
}

async function pinnedKey(key: SigningKey) {
  const read = await readKey({ armoredKey: key.armored })
  if (read.getFingerprint().toLowerCase() !== key.fingerprint.toLowerCase()) {
    throw new BridgeSignatureError("the signing key does not have the pinned fingerprint")
  }
  return read
}

export async function verifySignature(
  data: Uint8Array,
  signature: Uint8Array,
  key: SigningKey,
): Promise<void> {
  const verificationKey = await pinnedKey(key)
  try {
    const result = await verify({
      message: await createMessage({ binary: data }),
      signature: await readSignature({ binarySignature: signature }),
      verificationKeys: verificationKey,
      expectSigned: true,
      format: "binary",
    })
    if (result.signatures.length === 0) throw new Error("no signature")
    for (const each of result.signatures) await each.verified
  } catch {
    throw new BridgeSignatureError("the OpenPGP signature does not match Proton's pinned key")
  }
}
