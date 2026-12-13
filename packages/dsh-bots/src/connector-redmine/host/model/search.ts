export const SEARCH_TYPES = [
  "issues",
  "wiki_pages",
  "projects",
  "news",
  "documents",
  "changesets",
  "messages",
] as const

export type SearchType = (typeof SEARCH_TYPES)[number]

const TYPE_OF_EVENT: Readonly<Record<string, SearchType>> = {
  issue: "issues",
  "wiki-page": "wiki_pages",
  project: "projects",
  news: "news",
  document: "documents",
  changeset: "changesets",
  message: "messages",
  reply: "messages",
}

export function searchTypeOf(eventType: string): SearchType {
  const type = TYPE_OF_EVENT[eventType]
  if (type === undefined) {
    throw new Error(`Redmine's search result has the unknown type "${eventType}"`)
  }
  return type
}
