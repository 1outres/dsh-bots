import { ConnectorTargetPage } from "@loutres/dsh-connectors/client"
import type { SettingsSectionProps } from "./sections"

export function ConnectorsSection({ t, bot }: SettingsSectionProps) {
  return (
    <div className="dshb-bot-connectors" data-dshb-bot-connectors={bot.id}>
      <ConnectorTargetPage target={{ kind: "bot", id: bot.id }} />
      <p className="dshb-note" data-dshb-bot-connectors-accounts="">
        {t("connectors.sharedAccounts")}
      </p>
    </div>
  )
}
