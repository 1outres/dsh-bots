import type { ChannelInquiryView, InquiryChoiceView } from "@loutres/dsh-bot-core"
import { literal } from "../actions/render"
import type { DiscordComponentRow, DiscordMessageEdit } from "../discord"
import { clip } from "../interactions/render"
import { MESSAGE_LIMIT } from "../split"
import type { DiscordLocale } from "../texts"
import { encodeInquiryCustomId } from "./custom-id"
import { inquiryText } from "./texts"

const TITLE_LIMIT = 256
const DESCRIPTION_LIMIT = 4096
const BUTTON_LABEL_LIMIT = 80

const timestamp = (at: number, style: "f" | "R") => `<t:${Math.floor(at / 1000)}:${style}>`

function who(
  origin: { readonly surface: string; readonly who?: string },
  self: string,
  locale: DiscordLocale,
): string {
  if (origin.surface === "web") return inquiryText("byWeb", locale)
  return origin.surface === self
    ? inquiryText("byHere", locale, { person: origin.who ?? "" })
    : inquiryText("byChannel", locale, {
        person: literal(origin.who ?? ""),
        channel: literal(origin.surface),
      })
}

function choiceOf(inquiry: ChannelInquiryView, choiceId: string): InquiryChoiceView | undefined {
  return inquiry.choices.find((choice) => choice.id === choiceId)
}

export function inquiryStatusLine(
  inquiry: ChannelInquiryView,
  self: string,
  locale: DiscordLocale,
): string {
  const { status } = inquiry
  switch (status.state) {
    case "open":
      return inquiryText("pending", locale, { expires: timestamp(inquiry.expiresAt, "R") })
    case "answered": {
      const chosen = choiceOf(inquiry, status.choice)
      const key = chosen?.tone === "deny" ? "answeredDeny" : "answered"
      return inquiryText(key, locale, {
        choice: literal(chosen?.label ?? status.choice),
        who: who(status.origin, self, locale),
      })
    }
    case "expired":
      return inquiryText("expired", locale)
    case "withdrawn":
      return inquiryText("withdrawn", locale)
  }
}

function styleOf(choice: InquiryChoiceView): "success" | "danger" | "secondary" {
  switch (choice.tone) {
    case "allow":
      return "success"
    case "deny":
      return "danger"
    case "neutral":
      return "secondary"
  }
}

function choicesRow(inquiry: ChannelInquiryView): DiscordComponentRow {
  return inquiry.choices.map((choice) => ({
    kind: "button" as const,
    customId: encodeInquiryCustomId(inquiry.id, choice.id),
    label: clip(choice.label, BUTTON_LABEL_LIMIT),
    style: styleOf(choice),
    disabled: false,
  }))
}

export function renderInquiryCard(
  inquiry: ChannelInquiryView,
  self: string,
  locale: DiscordLocale,
): DiscordMessageEdit {
  const open = inquiry.status.state === "open"
  const place = [inquiry.connector, inquiry.account]
    .filter((part): part is string => part !== undefined)
    .map(literal)
    .join(" · ")
  const parts = [
    ...(place === "" ? [] : [`-# ${place}`]),
    ...(inquiry.body === "" ? [] : [clip(inquiry.body, DESCRIPTION_LIMIT)]),
  ]
  return {
    content: clip(inquiryStatusLine(inquiry, self, locale), MESSAGE_LIMIT),
    embeds: [
      {
        title: clip(inquiry.title, TITLE_LIMIT),
        ...(parts.length === 0 ? {} : { description: clip(parts.join("\n\n"), DESCRIPTION_LIMIT) }),
      },
    ],
    components: open ? [choicesRow(inquiry)] : [],
  }
}

export function goneInquiryCard(locale: DiscordLocale): DiscordMessageEdit {
  return { content: inquiryText("gone", locale), components: [] }
}
