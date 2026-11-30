import { domainToASCII } from "node:url"

export interface Mailbox {
  readonly name?: string
  readonly address: string
}

const ADDRESS = /^[^\s@<>()",;:\\[\]]+@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/
const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u

export function parseMailbox(input: string): Mailbox {
  if (CONTROL.test(input))
    throw new Error(`"${input.replace(CONTROL, "?")}" has a line break or control character`)
  const text = input.trim()
  const angled = /^(.*)<([^<>]+)>$/.exec(text)
  const address = (angled?.[2] ?? text).trim()
  if (!ADDRESS.test(address)) throw new Error(`"${text}" is not an email address`)
  const name = angled?.[1]
    ?.trim()
    .replace(/^"(.*)"$/, "$1")
    .trim()
  return name === undefined || name === "" ? { address } : { name, address }
}

export function parseMailboxes(inputs: readonly string[] | undefined, what: string): Mailbox[] {
  const list = (inputs ?? []).map((input) => {
    try {
      return parseMailbox(input)
    } catch (error) {
      throw new Error(`${what}: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
  return list
}

export function showMailbox(mailbox: Mailbox): string {
  return mailbox.name === undefined ? mailbox.address : `${mailbox.name} <${mailbox.address}>`
}

export function splitAddressList(header: string): string[] {
  const parts: string[] = []
  let current = ""
  let quoted = false
  let angled = false
  for (const char of header) {
    if (char === '"') quoted = !quoted
    if (!quoted && char === "<") angled = true
    if (!quoted && char === ">") angled = false
    if (char === "," && !quoted && !angled) {
      parts.push(current)
      current = ""
    } else {
      current += char
    }
  }
  parts.push(current)
  return parts
}

export function readMailboxes(header: string | undefined): Mailbox[] {
  if (header === undefined || header.trim() === "") return []
  return splitAddressList(header).flatMap((part) => {
    try {
      return [parseMailbox(part.replace(/[\r\n]+/g, " "))]
    } catch {
      return []
    }
  })
}

export const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export function domainOf(address: string): string {
  const domain = address.slice(address.lastIndexOf("@") + 1)
  const ascii = domainToASCII(domain.toLowerCase())
  if (ascii === "") throw new Error(`"${address}" has no valid domain`)
  return ascii
}

const ENCODED_WORD = /=\?[^?]*\?[bBqQ]\?/

export function parseAddressList(
  header: string,
  decodeName: (name: string) => string,
): Mailbox[] | undefined {
  const mailboxes: Mailbox[] = []
  for (const part of splitAddressList(header.replace(/\r?\n[\t ]+/g, " "))) {
    const text = part.trim()
    const angled = /^(.*)<([^<>]+)>$/.exec(text)
    const address = (angled?.[2] ?? text).trim()
    if (CONTROL.test(text) || ENCODED_WORD.test(address) || !ADDRESS.test(address)) return undefined
    const raw = angled?.[1]
      ?.trim()
      .replace(/^"(.*)"$/, "$1")
      .trim()
    const name = raw === undefined || raw === "" ? undefined : decodeName(raw).trim()
    mailboxes.push(name === undefined || name === "" ? { address } : { name, address })
  }
  return mailboxes.length === 0 ? undefined : mailboxes
}
