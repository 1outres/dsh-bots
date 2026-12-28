import type { ChannelInquiryView, InquiryOriginView } from "../../shared/inquiries"
import type { Translate } from "../types"

export type InquiryTone = "warning" | "success" | "idle"

function originText(t: Translate, origin: InquiryOriginView): string {
  if (origin.surface === "web") return t("inquiries.origin.web")
  return origin.who === undefined
    ? t("inquiries.origin.channel.unknown", { surface: origin.surface })
    : t("inquiries.origin.channel", { person: origin.who, surface: origin.surface })
}

export function choiceText(inquiry: ChannelInquiryView, choiceId: string): string {
  return inquiry.choices.find((choice) => choice.id === choiceId)?.label ?? choiceId
}

export function inquiryTone(inquiry: ChannelInquiryView): InquiryTone {
  switch (inquiry.status.state) {
    case "open":
      return "warning"
    case "answered": {
      const { choice: choiceId } = inquiry.status
      const choice = inquiry.choices.find((item) => item.id === choiceId)
      return choice?.tone === "allow" ? "success" : "idle"
    }
    case "expired":
    case "withdrawn":
      return "idle"
  }
}

export function inquiryOutcome(t: Translate, inquiry: ChannelInquiryView): string | undefined {
  const { status } = inquiry
  switch (status.state) {
    case "open":
      return undefined
    case "answered":
      return t("inquiries.outcome.answered", {
        choice: choiceText(inquiry, status.choice),
        origin: originText(t, status.origin),
      })
    case "expired":
      return t("inquiries.outcome.expired")
    case "withdrawn":
      return t("inquiries.outcome.withdrawn")
  }
}
