import { markElement as markAttribute, markTab as markTabAttribute } from "../helper/marks"

export { checkMark } from "../helper/marks"

export const FILL_ATTRIBUTE = "data-dsh-fill"
export const PASSKEY_ATTRIBUTE = "data-dsh-passkey"

export const markElement = (mark: string) => markAttribute(FILL_ATTRIBUTE, mark)

export const markTab = (mark: string) => markTabAttribute(PASSKEY_ATTRIBUTE, mark)
