import type { ConnectorSender } from "@loutres/dsh-bot-core"
import { AUTHENTICATION_RESULTS, methodCount, resultsBy } from "../auth/results"
import { domainOf } from "../model/addresses"
import { fieldsNamed, type ReadMessage } from "../model/message"
import { isOwn, type SenderJudge, singleFrom } from "./sender"

export const PROTON_AUTHSERV_ID = "mail.protonmail.ch"
export const PROTON_DOMAINS: readonly string[] = [
  "proton.me",
  "protonmail.com",
  "protonmail.ch",
  "pm.me",
]

const ORIGIN = "x-pm-origin"

function externalVerified(message: ReadMessage, domain: string): boolean {
  const headers = fieldsNamed(message, AUTHENTICATION_RESULTS)
  if (methodCount(headers, PROTON_AUTHSERV_ID, "dmarc") !== 1) return false
  const dmarc = resultsBy(headers, PROTON_AUTHSERV_ID).filter((result) => result.method === "dmarc")
  if (dmarc.length !== 1) return false
  const [verdict] = dmarc
  return verdict?.result === "pass" && verdict.properties["header.from"]?.toLowerCase() === domain
}

export function isProtonDomain(domain: string): boolean {
  return PROTON_DOMAINS.some((proton) => domain === proton || domain.endsWith(`.${proton}`))
}

function internalVerified(message: ReadMessage, domain: string): boolean {
  return provedInternal(message) && isProtonDomain(domain)
}

function originOf(message: ReadMessage): string | undefined {
  const origins = fieldsNamed(message, ORIGIN)
  return origins.length === 1 ? origins[0]?.trim().toLowerCase() : undefined
}

function provedInternal(message: ReadMessage): boolean {
  return (
    originOf(message) === "internal" && fieldsNamed(message, AUTHENTICATION_RESULTS).length === 0
  )
}

function verified(message: ReadMessage, domain: string): boolean {
  const origin = originOf(message)
  if (origin === "external") return externalVerified(message, domain)
  if (origin === "internal") return internalVerified(message, domain)
  return false
}

export const protonSender: SenderJudge = (message, own): ConnectorSender => {
  const from = singleFrom(message)
  if (from === undefined) return { kind: "anonymous" }
  if (isOwn(from.address, own) && provedInternal(message)) return { kind: "self" }
  return {
    kind: "external",
    address: from.address,
    verified: verified(message, domainOf(from.address)),
  }
}
