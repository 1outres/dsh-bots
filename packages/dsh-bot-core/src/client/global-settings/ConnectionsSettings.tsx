import type { ReactNode } from "react"
import type {
  BotConnectionsSnapshot,
  ConnectionProviderView,
  OAuthClientView,
  OAuthSecretChange,
} from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import { AccountsGroup } from "../accounts/AccountsGroup"
import { ProviderReadinessGroup } from "../accounts/ProviderReadiness"
import type { ConnectionsFeed } from "../connections-model"
import { providerReady, redirectUriOf } from "../connections-view"
import { useObservable } from "../hooks"
import { IconConnectors } from "../icons"
import { failureText } from "../settings/failure-text"
import type { Translate } from "../types"
import {
  Code,
  type CommitResult,
  CopyButton,
  commitWith,
  EmptyState,
  ErrorText,
  Group,
  LinkRow,
  Row,
  SecretRow,
  Tag,
  TextFieldRow,
} from "../ui"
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
  const redirectUri = redirectUriOf(window.location.origin, props.callbackPath)
  const configure = (clientId: string, clientSecret: OAuthSecretChange): Promise<CommitResult> =>
    commitWith(
      () => connections.configureClient(provider.id, { clientId, clientSecret }),
      (cause) => failureText(t, cause),
    )
  const clientId = client.clientId ?? ""
  return (
    <Group
      title={provider.name}
      tag={provider.development ? <Tag>{t("connections.dev")}</Tag> : undefined}
    >
      <Row
        label={t("oauth.redirect")}
        trailing={
          <>
            <Code>{redirectUri}</Code>
            <CopyButton
              text={redirectUri}
              label={t("oauth.copy")}
              copiedLabel={t("oauth.copied")}
              marks={{ "data-dshb-oauth-copy": "" }}
            />
          </>
        }
        marks={{ "data-dshb-oauth-redirect": redirectUri }}
      />
      <TextFieldRow
        label={t("oauth.clientId")}
        value={clientId}
        commit={(text) => configure(text.trim(), { op: "keep" })}
        marks={{ "data-dshb-oauth-client": "" }}
      />
      <SecretRow
        t={t}
        label={t("oauth.clientSecret")}
        saved={client.secretSet}
        commit={(secret) => configure(clientId, { op: "set", value: secret.trim() })}
        remove={() => configure(clientId, { op: "clear" })}
        marks={{ "data-dshb-oauth-secret": "" }}
      />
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
