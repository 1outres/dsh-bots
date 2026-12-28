import type { ChannelInquiryView, InquiryChoiceView } from "@loutres/dsh-bot-core"
import { DIGITS } from "../cards/keys"
import { escapeMarkdown } from "../format/markdown"
import type { MatrixLocale } from "../texts"
import { inquiryText } from "./texts"

export interface RenderedInquiryCard {
  readonly markdown: string
  readonly seeds: readonly string[]
}

const when = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`

function choiceOf(inquiry: ChannelInquiryView, choiceId: string): InquiryChoiceView | undefined {
  return inquiry.choices.find((choice) => choice.id === choiceId)
}

function originText(
  origin: { readonly surface: string; readonly who?: string },
  self: string,
  locale: MatrixLocale,
): string {
  if (origin.surface === "web") return inquiryText("byWeb", locale)
  return origin.surface === self
    ? inquiryText("byHere", locale, { person: escapeMarkdown(origin.who ?? "") })
    : inquiryText("byChannel", locale, {
        person: escapeMarkdown(origin.who ?? ""),
        channel: escapeMarkdown(origin.surface),
      })
}

function statusLine(inquiry: ChannelInquiryView, self: string, locale: MatrixLocale): string {
  const { status } = inquiry
  switch (status.state) {
    case "open":
      return inquiryText("pending", locale, { expires: when(inquiry.expiresAt) })
    case "answered": {
      const choice = choiceOf(inquiry, status.choice)
      const key = choice?.tone === "deny" ? "answeredDeny" : "answered"
      return inquiryText(key, locale, {
        choice: escapeMarkdown(choice?.label ?? status.choice),
        who: originText(status.origin, self, locale),
      })
    }
    case "expired":
      return inquiryText("expired", locale)
    case "withdrawn":
      return inquiryText("withdrawn", locale)
  }
}

export function renderInquiryCard(
  inquiry: ChannelInquiryView,
  self: string,
  locale: MatrixLocale,
): RenderedInquiryCard {
  const open = inquiry.status.state === "open"
  const place = [inquiry.connector, inquiry.account]
    .filter((part): part is string => part !== undefined)
    .map(escapeMarkdown)
    .join(" · ")
  const lines = [
    `**📨 ${escapeMarkdown(inquiry.title)}**`,
    ...(place === "" ? [] : ["", `*${place}*`]),
    ...(inquiry.body === "" ? [] : ["", inquiry.body]),
  ]
  if (open) {
    lines.push("", `**${inquiryText("whichCard", locale)}**`)
    for (const [at, choice] of inquiry.choices.entries()) {
      const mark = at < DIGITS.length ? DIGITS[at] : `${at + 1}.`
      lines.push(`${mark} **${escapeMarkdown(choice.label)}**`)
    }
    lines.push("", inquiryText("how", locale))
  }
  lines.push("", statusLine(inquiry, self, locale))
  return {
    markdown: lines.join("\n"),
    seeds: open ? inquiry.choices.slice(0, DIGITS.length).map((_, at) => DIGITS[at] as string) : [],
  }
}

export function goneInquiryCard(locale: MatrixLocale): string {
  return `**📨 ${inquiryText("gone", locale)}**`
}
