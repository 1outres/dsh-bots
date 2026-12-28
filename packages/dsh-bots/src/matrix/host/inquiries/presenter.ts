import type { BotChannelLink, ChannelInquiryView } from "@loutres/dsh-bot-core"
import { digitOf } from "../cards/keys"
import type { SerialQueue } from "../queue"
import type { InquiryCards } from "../records/inquiries"
import type { RoomPoster } from "../room"
import type { MatrixLocale } from "../texts"
import { goneInquiryCard, renderInquiryCard } from "./render"
import { inquiryText } from "./texts"

export interface InquiryPresenterDeps {
  readonly link: Pick<BotChannelLink, "answerInquiry" | "inquiry">
  readonly poster: RoomPoster
  readonly records: InquiryCards
  roomId(): Promise<string>
  readonly self: string
  readonly locale: MatrixLocale
  readonly outbound: SerialQueue
  closed(): boolean
  warn(message: string): void
}

export interface InquiryPresenter {
  start(): Promise<void>
  received(inquiry: ChannelInquiryView): Promise<void>
  react(target: string, key: string, sender: string): boolean
  reply(target: string, text: string, sender: string, replyEventId: string): boolean
  command(text: string, replyTo: string | undefined, sender: string, eventId: string): boolean
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const answerNumberOf = (text: string): number | undefined => {
  const match = /^!answer\s+(\d+)\s*$/i.exec(text.trim())
  return match === null ? undefined : Number(match[1])
}

export function createInquiryPresenter(deps: InquiryPresenterDeps): InquiryPresenter {
  const { records, poster, locale, link } = deps
  const warned = new Set<string>()
  const guard = (what: string) => (error: unknown) => {
    if (!deps.closed()) deps.warn(`bot-matrix: could not ${what}: ${messageOf(error)}`)
  }
  const render = (inquiry: ChannelInquiryView) => renderInquiryCard(inquiry, deps.self, locale)

  const finish = async (card: { readonly inquiryId: string }, markdown: string) => {
    const record = records.card(card.inquiryId)
    if (record === undefined) return
    await poster.edit(record.eventId, markdown)
    for (const seed of record.seeds) await poster.redact(seed).catch(guard("take back a reaction"))
    await records.forget(record.inquiryId)
  }

  const show = async (inquiry: ChannelInquiryView) => {
    const card = records.card(inquiry.id)
    if (inquiry.status.state !== "open") {
      if (card === undefined) return
      await finish(card, render(inquiry).markdown)
      return
    }
    if (card !== undefined) {
      const rendered = render(inquiry)
      await poster.edit(card.eventId, rendered.markdown)
      return
    }
    if (link.inquiry(inquiry.id)?.status.state !== "open") return
    const roomId = await deps.roomId()
    const rendered = render(inquiry)
    const eventId = await poster.text(rendered.markdown)
    const seeds: string[] = []
    for (const seed of rendered.seeds) seeds.push(await poster.react(eventId, seed))
    await records.saveCard({ inquiryId: inquiry.id, roomId, eventId, seeds })
  }

  const settle = async () => {
    for (const card of records.cards()) {
      const inquiry = link.inquiry(card.inquiryId)
      if (inquiry?.status.state === "open") {
        await poster.edit(card.eventId, render(inquiry).markdown)
        continue
      }
      await finish(
        card,
        inquiry === undefined ? goneInquiryCard(locale) : render(inquiry).markdown,
      ).catch(guard("update a question card"))
    }
  }

  const notice = (text: string, replyTo: string | undefined) =>
    deps.outbound.push(async () => {
      await poster.notice(text, replyTo).catch(guard("say why an answer was refused"))
    })

  const answer = async (
    card: { readonly inquiryId: string; readonly eventId: string },
    choice: string,
    sender: string,
    replyTo: string | undefined,
  ): Promise<boolean> => {
    const result = await link.answerInquiry(card.inquiryId, choice, sender)
    if (result.accepted || result.reason === "closed") {
      await deps.outbound.push(async () => {
        await show(result.inquiry).catch(guard("update a question card"))
      })
      return true
    }
    switch (result.reason) {
      case "not-approver": {
        if (warned.has(`${card.inquiryId}:${sender}`)) return true
        warned.add(`${card.inquiryId}:${sender}`)
        await notice(inquiryText("notApprover", locale), replyTo ?? card.eventId)
        return true
      }
      case "unknown-choice":
        await notice(inquiryText("unknownChoice", locale), replyTo ?? card.eventId)
        return true
      case "no-owner":
        await notice(inquiryText("noOwner", locale), replyTo ?? card.eventId)
        return true
      case "closing":
        await notice(inquiryText("closing", locale), replyTo ?? card.eventId)
        return true
      case "not-found":
        await deps.outbound.push(async () => {
          await finish(card, goneInquiryCard(locale)).catch(guard("end a question card"))
        })
        return true
    }
  }

  const cardByEvent = (eventId: string) => records.byEvent(eventId)
  const choiceAt = (inquiry: ChannelInquiryView, number: number): string | undefined =>
    inquiry.choices[number]?.id

  return {
    start: () =>
      deps.outbound.push(async () => {
        if (deps.closed()) return
        await settle()
      }),
    received: (inquiry) =>
      deps.outbound.push(async () => {
        if (deps.closed()) return
        await show(inquiry).catch(guard("show a question card"))
      }),
    react(target, key, sender) {
      const card = cardByEvent(target)
      if (card === undefined) return false
      const digit = digitOf(key)
      if (digit === undefined) return true
      const inquiry = link.inquiry(card.inquiryId)
      if (inquiry === undefined) {
        void deps.outbound
          .push(() => finish(card, goneInquiryCard(locale)))
          .catch(guard("end a question card"))
        return true
      }
      const choice = choiceAt(inquiry, digit)
      if (choice === undefined) return true
      void answer(card, choice, sender, undefined).catch(guard("take an answer to a question"))
      return true
    },
    reply(target, text, sender, replyEventId) {
      const card = cardByEvent(target)
      if (card === undefined) return false
      const number = answerNumberOf(text)
      if (number === undefined) return false
      const inquiry = link.inquiry(card.inquiryId)
      const choice = inquiry === undefined ? undefined : choiceAt(inquiry, number - 1)
      if (choice === undefined) {
        void notice(inquiryText("badNumber", locale), replyEventId)
        return true
      }
      void answer(card, choice, sender, replyEventId).catch(guard("take an answer to a question"))
      return true
    },
    command(text, replyTo, sender, eventId) {
      const number = answerNumberOf(text)
      if (number === undefined) return false
      const replyCard = replyTo === undefined ? undefined : cardByEvent(replyTo)
      const open = records
        .cards()
        .filter((card) => link.inquiry(card.inquiryId)?.status.state === "open")
      const card = replyCard ?? (open.length === 1 ? open[0] : undefined)
      if (card === undefined) {
        void notice(inquiryText("whichCard", locale), eventId)
        return true
      }
      const inquiry = link.inquiry(card.inquiryId)
      const choice = inquiry === undefined ? undefined : choiceAt(inquiry, number - 1)
      if (choice === undefined) {
        void notice(inquiryText("badNumber", locale), eventId)
        return true
      }
      void answer(card, choice, sender, eventId).catch(guard("take an answer to a question"))
      return true
    },
  }
}
