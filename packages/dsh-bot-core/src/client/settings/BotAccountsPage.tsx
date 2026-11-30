import type { BotView } from "../../shared/bots"
import type { BotConnectionsSnapshot, ConnectionProviderView } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { AccountsGroup } from "../accounts/AccountsGroup"
import { ReadinessRow } from "../accounts/ProviderReadiness"
import type { ConnectionsFeed } from "../connections-model"
import type { Translate } from "../types"
import { Button, Group, PageTitle, Row, StatusPill, Tag } from "../ui"
import type { SettingsSectionProps } from "./sections"

export interface BotAccountsPageProps {
  readonly t: Translate
  readonly bot: BotView
  readonly provider: ConnectionProviderView
  readonly snapshot: BotConnectionsSnapshot
  readonly connections: ConnectionsFeed
  readonly confirm: SettingsSectionProps["confirm"]
  openGlobalSettings(): void
  text(text: ConnectorText): string
}

export function BotAccountsPage(props: BotAccountsPageProps) {
  const { t, provider } = props
  const { method } = provider
  return (
    <div className="dshb-settings-groups" data-dshb-accounts-page={provider.id}>
      <PageTitle tag={provider.development ? <Tag>{t("connections.dev")}</Tag> : undefined}>
        {provider.name}
      </PageTitle>
      {method.kind === "managed" && method.readiness.state !== "ready" && (
        <Group>
          <ReadinessRow t={t} provider={provider} readiness={method.readiness} />
        </Group>
      )}
      {method.kind === "oauth" && !method.client.configured && (
        <Group>
          <Row
            label={t("connections.client")}
            trailing={
              <>
                <StatusPill tone="warning" label={t("connections.standing.unconfigured")} />
                <Button
                  variant="row"
                  onClick={props.openGlobalSettings}
                  marks={{ "data-dshb-connections-setup": "" }}
                >
                  {t("connections.setup.open")}
                </Button>
              </>
            }
          />
        </Group>
      )}
      <AccountsGroup
        t={t}
        provider={provider}
        snapshot={props.snapshot}
        connections={props.connections}
        confirm={props.confirm}
        bot={props.bot}
        text={props.text}
      />
    </div>
  )
}
