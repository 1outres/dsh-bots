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
