import { X509Certificate } from "node:crypto"
import type { ConnectionOptions, PeerCertificate } from "node:tls"
import { MailServerError } from "./mailbox"

export const CERTIFICATE_MISMATCH = "the mail server's certificate is not the pinned one"
export const CERTIFICATE_INVALID = "the pinned certificate is expired or not valid yet"
export const NO_STARTTLS =
  "the mail server does not offer STARTTLS, so nothing was sent in plain text"

export function pinnedTls(certificate: string): ConnectionOptions {
  const pinned = new X509Certificate(certificate)
  return {
    ca: [certificate],
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    checkServerIdentity: (_host: string, peer: PeerCertificate) =>
      peer.raw !== undefined && pinned.raw.equals(peer.raw)
        ? undefined
        : new MailServerError("certificate", CERTIFICATE_MISMATCH),
  }
}

const NETWORK = /^(ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EPIPE|EHOSTUNREACH)$/
const VALIDITY =
  /CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|certificate has expired|certificate is not yet valid/i
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|certificate/i

export function connectionProblem(error: unknown): MailServerError {
  if (error instanceof MailServerError) return error
  const code = String((error as { code?: unknown } | null)?.code ?? "")
  const message = error instanceof Error ? error.message : String(error)
  const tlsFailed = (error as { tlsFailed?: unknown } | null)?.tlsFailed === true
  if (VALIDITY.test(code) || VALIDITY.test(message)) {
    return new MailServerError("certificate", CERTIFICATE_INVALID)
  }
  if (CERTIFICATE.test(code) || CERTIFICATE.test(message)) {
    return new MailServerError("certificate", CERTIFICATE_MISMATCH)
  }
  if (tlsFailed || (code === "ETLS" && /upgrading connection with STARTTLS/i.test(message))) {
    return new MailServerError("tls", NO_STARTTLS)
  }
  if (NETWORK.test(code)) {
    return new MailServerError("connection", `the mail server cannot be reached (${code})`)
  }
  return new MailServerError("server", message)
}
