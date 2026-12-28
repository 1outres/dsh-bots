import type { BotChannelLink, ChannelInquiryView } from "@loutres/dsh-bot-core"
import type { DiscordActions, DiscordComponentPress } from "../discord"
import { domainClosed } from "../domain"
import type { DiscordPlace } from "../home"
import type { HomeTarget } from "../home-target"
import type { SerialQueue } from "../queue"
import { type DiscordLocale, localeOf, notHomeText } from "../texts"
import { decodeInquiryCustomId } from "./custom-id"
import type { InquiryCards } from "./records"
import { goneInquiryCard, renderInquiryCard } from "./render"
import { inquiryText } from "./texts"

export interface InquiryPresenterDeps {
  link: Pick<BotChannelLink, "answerInquiry" | "inquiry">
  actions: Pick<DiscordActions, "send" | "edit">
  cards: InquiryCards
  home: HomeTarget
  atHome(place: DiscordPlace): boolean
  locale: DiscordLocale
  self: string
  outbound: SerialQueue
  closed(): boolean
  warn(message: string): void
}

export interface InquiryPresenter {
  start(): Promise<void>
  received(inquiry: ChannelInquiryView): Promise<void>
  press(press: DiscordComponentPress): Promise<void>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createInquiryPresenter(deps: InquiryPresenterDeps): InquiryPresenter {
  const { cards, link, locale } = deps
  const render = (inquiry: ChannelInquiryView) => renderInquiryCard(inquiry, deps.self, locale)
  const warnUnlessClosed = (what: string) => (error: unknown) => {
    if (!deps.closed() && !domainClosed(error))
      deps.warn(`bot-discord: ${what}: ${messageOf(error)}`)
  }

  const show = async (inquiry: ChannelInquiryView) => {
    const open = inquiry.status.state === "open"
    const card = cards.card(inquiry.id)
    if (card !== undefined) {
      const outcome = await deps.actions.edit(card.channelId, card.messageId, render(inquiry))
      if (outcome === "missing" || !open) await cards.forget(inquiry.id)
      if (outcome === "edited") return
    }
    if (!open || link.inquiry(inquiry.id)?.status.state !== "open") return
    const home = await deps.home.channel()
    const message = render(inquiry)
    const messageId = await deps.actions.send(home.channelId, {
      content: message.content,
      embeds: message.embeds ?? [],
      components: message.components,
    })
    await cards.save({ inquiryId: inquiry.id, channelId: home.channelId, messageId })
  }

  const settle = async () => {
    for (const card of cards.all()) {
      if (deps.closed()) return
      const inquiry = link.inquiry(card.inquiryId)
      if (inquiry?.status.state === "open") continue
      await deps.actions
        .edit(
          card.channelId,
          card.messageId,
          inquiry === undefined ? goneInquiryCard(locale) : render(inquiry),
        )
        .catch(warnUnlessClosed("could not update a question"))
      await cards.forget(card.inquiryId)
    }
  }

  async function onPress(press: DiscordComponentPress) {
    const theirs = localeOf(press.locale)
    if (!deps.atHome(press)) return press.reply({ content: notHomeText(theirs), ephemeral: true })
    const decoded = decodeInquiryCustomId(press.customId)
    if (decoded === undefined) return press.update(goneInquiryCard(locale))
    const result = await link.answerInquiry(decoded.inquiryId, decoded.choice, press.userId)
    if (result.accepted || result.reason === "closed") {
      await cards.forget(decoded.inquiryId)
      return press.update(render(result.inquiry))
    }
    switch (result.reason) {
      case "not-approver":
        return press.reply({ content: inquiryText("notApprover", theirs), ephemeral: true })
      case "closing":
        return press.reply({ content: inquiryText("closing", theirs), ephemeral: true })
      case "unknown-choice":
        return press.reply({ content: inquiryText("unknownChoice", theirs), ephemeral: true })
      case "no-owner":
        return press.reply({ content: inquiryText("noOwner", theirs), ephemeral: true })
      case "not-found":
        return press.update(goneInquiryCard(locale))
    }
  }

  return {
    start: () =>
      deps.outbound.push(async () => {
        if (!deps.closed()) await settle()
      }),
    received: (inquiry) =>
      deps.outbound.push(async () => {
        if (deps.closed()) return
        await show(inquiry).catch(warnUnlessClosed("could not show a question"))
      }),
    async press(press) {
      try {
        await onPress(press)
      } catch (error) {
        warnUnlessClosed("could not answer a question button")(error)
      }
    },
  }
}
