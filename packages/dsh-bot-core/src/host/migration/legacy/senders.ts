import type { LegacyConnectorSender, LegacySenderPolicyRecord } from "./domains"

const MAX_ADDRESS = 320
const MAX_DOMAIN = 253
const LOCAL_PART = /^[^\s@<>()",;:\\[\]\p{Cc}\p{Cf}]+$/u
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/
const WILDCARD = "*."

const hostnameOf = (input: string): string | undefined => {
  if (input === "" || input.length > MAX_DOMAIN || /[\s/?#@:\\[\]%]/u.test(input)) return undefined
  let hostname: string
  try {
    hostname = new URL(`http://${input}`).hostname
  } catch {
    return undefined
  }
  const labels = hostname.split(".")
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return undefined
  if (/^[0-9]+$/.test(labels.at(-1) ?? "")) return undefined
  return hostname
}

const normalizeSenderAddress = (input: string): string | undefined => {
  const text = input.trim().toLowerCase()
  if (text.length > MAX_ADDRESS) return undefined
  const at = text.lastIndexOf("@")
  if (at <= 0) return undefined
  const local = text.slice(0, at)
  const domain = hostnameOf(text.slice(at + 1))
  if (!LOCAL_PART.test(local) || domain === undefined) return undefined
  return `${local}@${domain}`
}

const senderDomainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1)

const isWildcardDomain = (match: { readonly kind: string; readonly value: string }) =>
  match.kind === "domain" && match.value.startsWith(WILDCARD)

const domainOfMatch = (match: { readonly kind: string; readonly value: string }) =>
  match.kind === "address"
    ? senderDomainOf(match.value)
    : isWildcardDomain(match)
      ? match.value.slice(WILDCARD.length)
      : match.value

const domainSpecificity = (
  rule: { readonly kind: string; readonly value: string },
  domain: string,
): number | undefined => {
  if (rule.kind !== "domain") return undefined
  if (!isWildcardDomain(rule)) return rule.value === domain ? Number.MAX_SAFE_INTEGER : undefined
  const base = domainOfMatch(rule)
  return domain === base || domain.endsWith(`.${base}`) ? base.length : undefined
}

const senderRuleFor = (
  rules: LegacySenderPolicyRecord["rules"],
  address: string,
): LegacySenderPolicyRecord["rules"][number] | undefined => {
  const exact = rules.find((rule) => rule.match.kind === "address" && rule.match.value === address)
  if (exact !== undefined) return exact
  const domain = senderDomainOf(address)
  let best:
    | { readonly rule: LegacySenderPolicyRecord["rules"][number]; readonly specificity: number }
    | undefined
  for (const rule of rules) {
    const specificity = domainSpecificity(rule.match, domain)
    if (specificity === undefined) continue
    if (best === undefined || specificity > best.specificity) best = { rule, specificity }
  }
  return best?.rule
}

const unknownSender = (policy: LegacySenderPolicyRecord): boolean => {
  switch (policy.unknown) {
    case "allow":
      return true
    case "ask":
      return false
    case "deny":
      return false
  }
}

export function legacySenderVisible(
  policy: LegacySenderPolicyRecord,
  sender: LegacyConnectorSender,
): boolean {
  if (sender.kind === "self") return true
  if (sender.kind === "anonymous") return unknownSender(policy)
  const address = normalizeSenderAddress(sender.address)
  if (address === undefined) return unknownSender(policy)
  const rule = senderRuleFor(policy.rules, address)
  if (rule?.verdict === "deny") return false
  if (rule?.verdict === "allow" && sender.verified) return true
  return unknownSender(policy)
}

export const LEGACY_SCREENED_CONNECTORS: ReadonlySet<string> = new Set(["gmail", "protonmail"])
