import type { ConnectorJson } from "@loutres/dsh-bot-core"
import { oneLine, untrusted } from "@loutres/dsh-bot-mail"
import type { OutlinePagination } from "../outline/answers"
import { type DocumentFacts, stateText } from "./facts"

export type JsonObject = { readonly [key: string]: ConnectorJson }

export function documentData(facts: DocumentFacts): JsonObject {
  return {
    id: facts.id,
    title: facts.title,
    url: facts.url,
    state: facts.published ? "published" : "draft",
    place: facts.place,
    collectionId: facts.collectionId,
    parentDocumentId: facts.parentDocumentId,
    revision: facts.revision,
  }
}

export function documentLine(facts: DocumentFacts): string {
  const where = facts.collectionId === null ? "no collection" : `collection ${facts.collectionId}`
  return `- ${oneLine(facts.title) || "(untitled)"} · ${stateText(facts)} · ${where} · id ${facts.id} · ${facts.url}`
}

export function paginationData(pagination: OutlinePagination): ConnectorJson {
  return {
    offset: pagination.offset,
    limit: pagination.limit,
    ...(pagination.total === undefined ? {} : { total: pagination.total }),
  }
}

export function moreText(pagination: OutlinePagination, shown: number): string {
  if (pagination.total !== undefined) {
    const next = pagination.offset + shown
    return next < pagination.total
      ? `Shown ${pagination.offset + 1}-${next} of ${pagination.total}; call again with offset ${next} for more.`
      : `Shown all ${pagination.total}.`
  }
  return shown < pagination.limit
    ? "That is all."
    : `There may be more; call again with offset ${pagination.offset + shown}.`
}

export interface FittedBody {
  readonly text: string
  readonly shown: number
}

const NOTE_ROOM = 160

export function fittedBody(
  label: string,
  body: string,
  offset: number,
  room: number,
  again: (next: number) => string,
): FittedBody {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > body.length) {
    throw new Error(`offset must be from 0 to ${body.length}, the length of the text`)
  }
  const space = room - untrusted(label, "").length - NOTE_ROOM
  if (space < 1) throw new Error("the result has no room for the text")
  const part = body.slice(offset, offset + space)
  const next = offset + part.length
  const framed = untrusted(label, part)
  return {
    text:
      next < body.length
        ? `${framed}\n[${body.length - next} more characters: ${again(next)}]`
        : framed,
    shown: part.length,
  }
}
