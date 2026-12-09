import type { ReactNode } from "react"
import type {
  BotConnectionsSnapshot,
  ConnectionProviderView,
  OAuthClientView,
} from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { AccountsGroup } from "../accounts/AccountsGroup"
import { ConfiguredClientRows, RedirectUriRow } from "../accounts/OAuthClientRows"
import { ProviderReadinessGroup } from "../accounts/ProviderReadiness"
import type { ConnectionsFeed } from "../connections-model"
import { clientRegisters, providerReady } from "../connections-view"
import { useObservable } from "../hooks"
import { IconConnectors } from "../icons"
import type { Translate } from "../types"
import { EmptyState, ErrorText, Group, LinkRow, Row, Tag } from "../ui"
import type { GlobalSettingsSectionProps } from "./sections"

export interface ConnectionsSettingsDeps {
  readonly connections: ConnectionsFeed
  text(text: ConnectorText): string
}

export function ConnectionsSettings({
  t,
  confirm,
  connections,
  text,
}: GlobalSettingsSectionProps & ConnectionsSettingsDeps) {
  const state = useObservable(connections)
  if (state.status === "loading") {
    return (
      <Group>
        <Row label={t("connections.loading")} />
      </Group>
    )
  }
  if (state.status === "failed") {
    return <ErrorText>{t("connections.unavailable", { message: state.failure.message })}</ErrorText>
  }
  const { providers } = state.snapshot
  if (providers.length === 0) {
    return <EmptyState icon={<IconConnectors size={28} />} title={t("global.connections.none")} />
  }
  return (
    <div className="dshb-settings-groups" data-dshb-connections-settings="">
      {providers.map((provider) => (
        <ProviderSettings
          key={provider.id}
          t={t}
          confirm={confirm}
          connections={connections}
          text={text}
          provider={provider}
          snapshot={state.snapshot}
        />
      ))}
    </div>
  )
}

function ProviderSettings(props: {
  readonly t: Translate
  readonly confirm: GlobalSettingsSectionProps["confirm"]
  readonly connections: ConnectionsFeed
  readonly provider: ConnectionProviderView
  readonly snapshot: BotConnectionsSnapshot
  text(text: ConnectorText): string
}) {
  const { t, provider, connections } = props
  const accounts = (title: string, tag?: ReactNode) => (
    <AccountsGroup
      t={t}
      title={title}
      tag={tag}
      provider={provider}
      snapshot={props.snapshot}
      connections={connections}
      confirm={props.confirm}
      text={props.text}
    />
  )
  const { method } = provider
  switch (method.kind) {
    case "oauth":
      return (
        <div
          className="dshb-settings-groups dshb-connections-provider"
          data-dshb-oauth={provider.id}
        >
          <OAuthClientGroup
            t={t}
            provider={provider}
            client={method.client}
            callbackPath={method.callbackPath}
            connections={connections}
          />
          {providerReady(provider) && accounts(t("connections.group"))}
        </div>
      )
    case "managed":
      return (
        <div
          className="dshb-settings-groups dshb-connections-provider"
          data-dshb-managed={provider.id}
        >
          <ProviderReadinessGroup t={t} provider={provider} readiness={method.readiness} />
          {accounts(t("connections.group"))}
        </div>
      )
    case "credential":
    case "secret":
      return (
        <div
          className="dshb-settings-groups dshb-connections-provider"
          data-dshb-credential={provider.id}
        >
          {accounts(
            provider.name,
            provider.development ? <Tag>{t("connections.dev")}</Tag> : undefined,
          )}
        </div>
      )
  }
}

export function OAuthClientGroup(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly client: OAuthClientView
  readonly callbackPath: string
  readonly connections: ConnectionsFeed
}) {
  const { t, provider, client, connections } = props
  return (
    <Group
      title={provider.name}
      tag={provider.development ? <Tag>{t("connections.dev")}</Tag> : undefined}
    >
      <RedirectUriRow t={t} callbackPath={props.callbackPath} />
      {clientRegisters(client) ? (
        <Row
          label={t("oauth.client")}
          meta={client.configured ? t("oauth.registered") : t("oauth.notRegistered")}
          marks={{ "data-dshb-oauth-registered": client.configured ? "on" : "off" }}
        />
      ) : (
        <ConfiguredClientRows
          t={t}
          providerId={provider.id}
          client={client}
          connections={connections}
        />
      )}
      {provider.guide !== undefined && (
        <LinkRow
          label={t("oauth.guide")}
          href={provider.guide}
          marks={{ "data-dshb-oauth-guide": "" }}
        />
      )}
    </Group>
  )
}
