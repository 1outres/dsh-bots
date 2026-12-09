import type { OAuthClientView, OAuthSecretChange } from "../../shared/connections"
import type { ConnectionsFeed } from "../connections-model"
import { redirectUriOf } from "../connections-view"
import { failureText } from "../settings/failure-text"
import type { Translate } from "../types"
import {
  Code,
  type CommitResult,
  CopyButton,
  commitWith,
  Row,
  SecretRow,
  TextFieldRow,
} from "../ui"

export function RedirectUriRow(props: { readonly t: Translate; readonly callbackPath: string }) {
  const { t } = props
  const redirectUri = redirectUriOf(window.location.origin, props.callbackPath)
  return (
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
  )
}

export function ConfiguredClientRows(props: {
  readonly t: Translate
  readonly providerId: string
  readonly client: OAuthClientView
  readonly connections: Pick<ConnectionsFeed, "configureClient">
}) {
  const { t, providerId, client, connections } = props
  const configure = (clientId: string, clientSecret: OAuthSecretChange): Promise<CommitResult> =>
    commitWith(
      () => connections.configureClient(providerId, { clientId, clientSecret }),
      (cause) => failureText(t, cause),
    )
  const clientId = client.clientId ?? ""
  return (
    <>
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
    </>
  )
}
