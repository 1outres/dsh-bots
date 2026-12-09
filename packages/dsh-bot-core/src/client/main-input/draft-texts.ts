import { createPersistentValue } from "../persistent-value"

export type DraftTexts = Readonly<Record<string, string>>

export interface DraftTextStore {
  textOf(botId: string): string
  save(botId: string, text: string): void
}

export function parseDraftTexts(stored: unknown): DraftTexts {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) {
    throw new Error("expected an object of draft texts by bot id")
  }
  const entries = Object.entries(stored)
  for (const [botId, text] of entries) {
    if (typeof text !== "string") throw new Error(`the draft of ${botId} is not a string`)
  }
  return Object.fromEntries(entries)
}

export function withDraftText(texts: DraftTexts, botId: string, text: string): DraftTexts {
  const { [botId]: _previous, ...others } = texts
  return text === "" ? others : { ...others, [botId]: text }
}

export function createDraftTextStore(key: string): DraftTextStore {
  const texts = createPersistentValue<DraftTexts>({ key, parse: parseDraftTexts, initial: {} })
  return {
    textOf: (botId) => texts.getSnapshot()[botId] ?? "",
    save: (botId, text) => texts.set(withDraftText(texts.getSnapshot(), botId, text)),
  }
}
