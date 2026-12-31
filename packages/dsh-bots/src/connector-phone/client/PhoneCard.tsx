import { useState } from "react"
import type { PhoneCommand, PhoneView, PoolCommand } from "../shared/pool"
import type { Translate } from "./dsh"
import { QuestionRow } from "./QuestionRow"
import { type PanelBot, questionsOf } from "./questions"

export interface PhoneCardProps {
  readonly t: Translate
  readonly phone: PhoneView
  readonly bot: PanelBot
  readonly busy: boolean
  onAct(command: PoolCommand): void
}

const PRIMARY: readonly PhoneCommand[] = ["ready", "assign", "route", "restore"]

function toneOf(phone: PhoneView): "success" | "warning" | "idle" {
  if (phone.problem !== null) return "warning"
  if (phone.stage === "leased") return phone.routed ? "success" : "warning"
  return phone.stage === "free" || phone.stage === "kept" ? "idle" : "warning"
}

function botText(t: Translate, phone: PhoneView): string | null {
  const { bot } = phone
  if (bot === null) return null
  switch (phone.stage) {
    case "leased":
      return t("bot.leased", { bot })
    case "kept":
      return t("bot.kept", { bot })
    case "setup":
    case "reset":
      return t("bot.next", { bot })
    case "broken":
    case "retired":
      return t("bot.out", { bot })
    case "free":
      return null
  }
}

function guardText(t: Translate, { guard }: PhoneView): string | null {
  if (guard === null) return null
  return guard.kind === "missing"
    ? t("guard.missing", { names: guard.names.join(", ") })
    : t("guard.unread", { reason: guard.reason })
}

function hintOf(phone: PhoneView): "hint.setup" | "hint.reset" | "hint.route" | "hint.exit" | null {
  if (phone.stage === "setup") return "hint.setup"
  if (phone.stage === "reset") return "hint.reset"
  if (phone.stage !== "leased" || phone.routed) return null
  return phone.exit ? "hint.exit" : "hint.route"
}

export function PhoneCard({ t, phone, bot: viewer, busy, onAct }: PhoneCardProps) {
  const [asking, setAsking] = useState<PhoneCommand | null>(null)
  const mine = phone.botId === viewer.botId
  const act = (type: PhoneCommand) => {
    setAsking(null)
    onAct({ type, phoneId: phone.id })
  }
  const press = (type: PhoneCommand) => {
    if (questionsOf(phone, viewer, type).length === 0) act(type)
    else setAsking(type)
  }
  const bot = botText(t, phone)
  const hint = hintOf(phone)
  const guard = guardText(t, phone)
  const facts = [
    t(`connection.${phone.connection ?? "none"}`),
    ...(phone.battery === null ? [] : [t("battery", { level: phone.battery })]),
    t(`link.${phone.network}`),
  ]
  return (
    <section className="dsph-card" data-mine={mine || undefined} data-dsph-phone={phone.id}>
      <div className="dsph-line">
        <span className="dsph-dot" data-tone={toneOf(phone)} />
        <span className="dsph-name">{phone.model ?? phone.id}</span>
        <span className="dsph-spacer" />
        <span className="dsph-meta" data-dsph-stage={phone.stage}>
          {t(`stage.${phone.stage}`)}
        </span>
      </div>
      {bot !== null && <p className="dsph-meta">{mine ? `${bot} (${t("mine")})` : bot}</p>}
      <p className="dsph-meta">{facts.join(" · ")}</p>
      {phone.listed ? (
        <p className="dsph-meta">{t("network", { ssid: phone.ssid, vlan: phone.vlan })}</p>
      ) : (
        <p className="dsph-meta" data-tone="warning">
          {t("unlisted")}
        </p>
      )}
      {hint !== null && <p className="dsph-meta">{t(hint)}</p>}
      {phone.problem !== null && (
        <p className="dsph-meta" data-tone="danger">
          {phone.problem}
        </p>
      )}
      {guard !== null && (
        <p className="dsph-meta" data-tone="warning" data-dsph-guard="">
          {guard}
        </p>
      )}
      {asking === null ? (
        <div className="dsph-line">
          {phone.actions.map((action) => (
            <button
              key={action}
              type="button"
              className="dsph-button"
              data-primary={PRIMARY.includes(action) || undefined}
              data-dsph-act={action}
              disabled={busy}
              onClick={() => press(action)}
            >
              {t(`act.${action}`)}
            </button>
          ))}
        </div>
      ) : (
        <QuestionRow
          t={t}
          questions={questionsOf(phone, viewer, asking)}
          action={asking}
          busy={busy}
          onAct={() => act(asking)}
          onCancel={() => setAsking(null)}
        />
      )}
    </section>
  )
}
