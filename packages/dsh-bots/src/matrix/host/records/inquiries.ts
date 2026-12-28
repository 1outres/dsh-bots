import { type InquiryCardRecord, inquiryCardKey, type MatrixTables } from "./domain"

export type InquiryCard = Omit<InquiryCardRecord, "botId">

export interface InquiryCards {
  cards(): readonly InquiryCard[]
  card(inquiryId: string): InquiryCard | undefined
  byEvent(eventId: string): InquiryCard | undefined
  saveCard(card: InquiryCard): Promise<void>
  forget(inquiryId: string): Promise<void>
}

export function openInquiryCards(
  tables: Pick<MatrixTables, "inquiryCards">,
  botId: string,
): InquiryCards {
  const cards = () =>
    [...tables.inquiryCards.entries()]
      .map(([, value]) => value)
      .filter((value) => value.botId === botId)
  return {
    cards,
    card: (inquiryId) => tables.inquiryCards.get(inquiryCardKey(botId, inquiryId)),
    byEvent: (eventId) => cards().find((card) => card.eventId === eventId),
    saveCard: (card) =>
      tables.inquiryCards.put(inquiryCardKey(botId, card.inquiryId), { ...card, botId }),
    async forget(inquiryId) {
      await tables.inquiryCards.delete(inquiryCardKey(botId, inquiryId))
    },
  }
}
