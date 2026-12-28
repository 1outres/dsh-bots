import { useState } from "react"
import type { ChannelInquiryView } from "../../shared/inquiries"
import { localeFormat } from "../locale-format"
import type { Translate } from "../types"
import { Button, StatusPill } from "../ui"
import type { AnswerOutcome } from "./model"
import { inquiryOutcome, inquiryTone } from "./texts"

export interface InquiryCardProps {
  readonly t: Translate
  readonly inquiry: ChannelInquiryView
  readonly now: number
  answer(inquiryId: string, choice: string): Promise<AnswerOutcome>
}

export function InquiryCard({ t, inquiry, now, answer }: InquiryCardProps) {
  const format = localeFormat(t)
  const [busy, setBusy] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const open = inquiry.status.state === "open"
  const outcome = inquiryOutcome(t, inquiry)
  const meta = [
    inquiry.connector,
    inquiry.account,
    format.relative(inquiry.createdAt, now, "elapsed"),
  ]
    .filter((part) => part !== undefined)
    .join(" · ")
  const pick = async (choice: string) => {
    setBusy(choice)
    setError(undefined)
    const result = await answer(inquiry.id, choice)
    setBusy(undefined)
    if (result.kind === "unreachable") {
      setError(t("inquiries.refused.unreachable", { message: result.message }))
    } else if (!result.result.accepted && result.result.reason !== "closed") {
      setError(t(`inquiries.refused.${result.result.reason}`))
    }
  }
  return (
    <article
      className="dshb-action"
      data-state={inquiry.status.state}
      data-dshb-inquiry={inquiry.id}
      aria-label={inquiry.title}
    >
      <div className="dshb-action-status">
        <StatusPill
          tone={inquiryTone(inquiry)}
          label={t(`inquiries.state.${inquiry.status.state}`)}
        />
        {open && inquiry.expiresAt > now && (
          <span
            className="dshb-action-expiry"
            title={t("inquiries.expires", {
              at: format.instant(inquiry.expiresAt, "dateTime"),
            })}
            data-dshb-inquiry-expiry=""
          >
            {t("inquiries.expires", {
              at: format.relative(inquiry.expiresAt, now, "remaining"),
            })}
          </span>
        )}
      </div>
      <h3 className="dshb-action-title">{inquiry.title}</h3>
      {inquiry.body !== "" && (
        <pre className="dshb-action-text" data-dshb-inquiry-body="">
          {inquiry.body}
        </pre>
      )}
      {meta !== "" && (
        <p className="dshb-action-meta" title={format.instant(inquiry.createdAt, "dateTime")}>
          {meta}
        </p>
      )}
      {outcome !== undefined && (
        <p className="dshb-action-outcome" data-dshb-inquiry-outcome="">
          {outcome}
        </p>
      )}
      {error !== undefined && (
        <p className="dshb-action-error" role="alert">
          {error}
        </p>
      )}
      {open && (
        <div className="dshb-action-buttons" data-dshb-inquiry-choices="">
          {inquiry.choices.map((choice) => (
            <Button
              key={choice.id}
              variant={choice.tone === "allow" ? "primary" : "secondary"}
              {...(choice.tone === "deny" ? { tone: "danger" as const } : {})}
              disabled={busy !== undefined}
              marks={{ "data-dshb-inquiry-choice": choice.id }}
              onClick={() => void pick(choice.id)}
            >
              {busy === choice.id ? t("inquiries.answering") : choice.label}
            </Button>
          ))}
        </div>
      )}
    </article>
  )
}
