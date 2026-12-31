import type { ExitLinkRecord, ExitRecord, PhoneLinkRecord } from "@loutres/dsh-bot-core"

export type Exits = ReadonlyMap<string, ExitRecord>

export const phonesOf = ({ phones = [] }: ExitRecord): readonly PhoneLinkRecord[] => phones

export const allLinks = (record: ExitRecord): readonly ExitLinkRecord[] => [
  ...record.links,
  ...phonesOf(record),
]

export function withPhones(
  { phones: _, ...record }: ExitRecord,
  phones: readonly PhoneLinkRecord[],
): ExitRecord {
  return phones.length === 0 ? record : { ...record, phones }
}

export const linksOf = (exits: Exits): readonly ExitLinkRecord[] =>
  [...exits.values()].flatMap(allLinks)
