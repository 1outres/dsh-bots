import type { ConversationToolName, SessionToolName } from "../../internal"
import { counted } from "../plural"
import type { TextPage } from "./pages"

export interface ReadOn {
  readonly tool: Extract<SessionToolName | ConversationToolName, `${string}_read`>
  readonly args: Readonly<Record<string, string | number>>
}

const CHARACTERS = { one: "character", other: "characters" } as const
const MORE_CHARACTERS = { one: "more character", other: "more characters" } as const

const argText = ([name, value]: readonly [string, string | number]) =>
  `${name}=${typeof value === "string" ? JSON.stringify(value) : value}`

function callText(readOn: ReadOn, offset: number): string {
  return [
    readOn.tool,
    ...Object.entries(readOn.args).map(argText),
    argText(["offset", offset]),
  ].join(" ")
}

export function pageText(page: TextPage, readOn: ReadOn): string {
  if (page.next === undefined) return page.text
  return `${page.text}… [cut: ${counted(page.total - page.end, MORE_CHARACTERS)}; read on with ${callText(readOn, page.next)}]`
}

export function pageRange(page: TextPage): string {
  return page.total === 0
    ? "no characters (it is empty)"
    : `characters ${page.offset}–${page.end - 1} of ${page.total}`
}

export const pastEnd = (offset: number, total: number): string =>
  `offset ${offset} is past the end: the text has ${counted(total, CHARACTERS)}`
