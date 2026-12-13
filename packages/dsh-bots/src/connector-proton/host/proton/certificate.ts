import { X509Certificate } from "node:crypto"
import { mkdir, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import type { BridgeCalls } from "../bridge/api"

export async function exportCertificate(
  bridge: Pick<BridgeCalls, "exportTlsCertificates">,
  directory: string,
  name: string,
): Promise<string> {
  const target = join(directory, name)
  await mkdir(target, { mode: 0o700 })
  try {
    await bridge.exportTlsCertificates(target)
    const pem = await readFile(join(target, "cert.pem"), "utf8")
    new X509Certificate(pem)
    return pem
  } finally {
    await rm(target, { recursive: true, force: true })
  }
}
