import { readMailboxes, sameAddress } from "./addresses"
import type { OriginalFacts } from "./outgoing"

export interface SenderAddressRequest {
  readonly requested?: string
  readonly own: readonly string[]
  readonly main: string
  readonly original?: OriginalFacts
}

export type SenderKind = "account-only" | "choose"

function ownAddressesIn(original: OriginalFacts, own: readonly string[]): string[] {
  const found: string[] = []
  for (const mailbox of [...readMailboxes(original.to), ...readMailboxes(original.cc)]) {
    const address = own.find((each) => sameAddress(each, mailbox.address))
    if (address === undefined) continue
    if (found.some((each) => sameAddress(each, address))) continue
    found.push(address)
  }
  return found
}

export function chooseSenderAddress(request: SenderAddressRequest): string {
  const { requested, own, main, original } = request
  if (requested !== undefined) {
    const address = own.find((each) => sameAddress(each, requested))
    if (address === undefined) {
      throw new Error(
        `${requested} is not an address of this account; use one of: ${own.join(", ")}`,
      )
    }
    return address
  }
  if (original === undefined) return main
  const found = ownAddressesIn(original, own)
  const [only] = found
  return found.length === 1 && only !== undefined ? only : main
}
