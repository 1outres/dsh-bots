import type { ReactNode } from "react"
import type { Translate } from "./dsh"
import { PHONE_TABS, type PhoneTab } from "./tabs"

export interface PhoneTabsProps {
  readonly t: Translate
  readonly tab: PhoneTab
  onTab(tab: PhoneTab): void
  readonly children: ReactNode
}

export function PhoneTabs({ t, tab, onTab, children }: PhoneTabsProps) {
  return (
    <>
      <div className="dsph-tabs" role="tablist">
        {PHONE_TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            className="dsph-tab"
            aria-selected={name === tab}
            data-dsph-tab={name}
            onClick={() => onTab(name)}
          >
            {t(`tab.${name}`)}
          </button>
        ))}
      </div>
      <div className="dsph-body" role="tabpanel" aria-label={t(`tab.${tab}`)}>
        {children}
      </div>
    </>
  )
}

export interface LeaveQuestionProps {
  readonly t: Translate
  onLeave(): void
  onStay(): void
}

export function LeaveQuestion({ t, onLeave, onStay }: LeaveQuestionProps) {
  return (
    <div className="dsph-line" role="alert">
      <p className="dsph-meta" data-tone="warning">
        {t("leave.question")}
      </p>
      <button type="button" className="dsph-button" data-primary="" onClick={onLeave}>
        {t("leave.confirm")}
      </button>
      <button type="button" className="dsph-button" onClick={onStay}>
        {t("cancel")}
      </button>
    </div>
  )
}
