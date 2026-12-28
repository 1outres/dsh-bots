import { CUSTOM_ID_LIMIT } from "../discord"

const PREFIX = "dshq"
const INQUIRY_ID = /^[a-z][a-z0-9_-]{0,63}$/
const CHOICE_ID = /^[a-z][a-z0-9-]{0,31}$/

export function isInquiryCustomId(customId: string): boolean {
  return customId.startsWith(`${PREFIX}:`)
}

export function encodeInquiryCustomId(inquiryId: string, choiceId: string): string {
  if (!INQUIRY_ID.test(inquiryId)) throw new Error(`inquiry id "${inquiryId}" cannot be encoded`)
  if (!CHOICE_ID.test(choiceId)) throw new Error(`choice id "${choiceId}" cannot be encoded`)
  const id = `${PREFIX}:${inquiryId}:${choiceId}`
  if (id.length > CUSTOM_ID_LIMIT)
    throw new Error(`custom id "${id}" is longer than ${CUSTOM_ID_LIMIT}`)
  return id
}

export function decodeInquiryCustomId(
  customId: string,
): { readonly inquiryId: string; readonly choice: string } | undefined {
  const [prefix, inquiryId, choice, ...rest] = customId.split(":")
  if (prefix !== PREFIX || inquiryId === undefined || choice === undefined || rest.length > 0)
    return undefined
  if (!INQUIRY_ID.test(inquiryId) || !CHOICE_ID.test(choice)) return undefined
  return { inquiryId, choice }
}
