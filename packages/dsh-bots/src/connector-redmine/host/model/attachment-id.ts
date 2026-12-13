const ID = /^\d+$/

const LINK = /\/attachments\/(?:download\/)?(\d+)(?:\/[^?#]*)?(?:[?#].*)?$/

export function attachmentIdOf(argument: string): number {
  const direct = ID.exec(argument.trim())
  if (direct !== null) return Number(direct[0])
  const found = LINK.exec(argument.trim())
  if (found?.[1] !== undefined) return Number(found[1])
  throw new Error(`${argument} is not an attachment id or an /attachments/<id> link`)
}
