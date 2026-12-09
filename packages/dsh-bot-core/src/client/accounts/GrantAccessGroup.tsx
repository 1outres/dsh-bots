import type { BotConnectionsSnapshot } from "../../shared/connections"
import type { ConnectorSubject, ConnectorText } from "../../shared/connectors"
import type { ConnectionsFeed, ConnectionsState } from "../connections-model"
import type { ConnectorShown } from "../connector-shown"
import type { Translate } from "../types"
import { Button, Group, Row } from "../ui"
import { AttemptRow, BlockedSignInLink } from "./attempt-rows"
import { type GrantAccess, grantAccessOf, grantAccessRequestOf } from "./grant-access"
import { useSignIn } from "./sign-in"
import { useAccountAction } from "./use-account-action"

interface GrantAccessProps {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly view: ConnectorShown
  readonly connections: ConnectionsFeed
  readonly subject: ConnectorSubject
}

export function GrantAccessGroup(
  props: GrantAccessProps & { readonly accounts: ConnectionsState },
) {
  const { accounts, ...rest } = props
  if (accounts.status !== "ready") return null
  const access = grantAccessOf(props.view, accounts.snapshot)
  if (access === undefined) return null
  return <GrantAccessRows {...rest} access={access} snapshot={accounts.snapshot} />
}

function GrantAccessRows(
  props: GrantAccessProps & {
    readonly access: GrantAccess
    readonly snapshot: BotConnectionsSnapshot
  },
) {
  const { t, text, view, access, snapshot } = props
  const { provider } = access
  const { connector } = view
  const action = useAccountAction(t, text)
  const oauth = useSignIn({
    provider,
    connections: props.connections,
    snapshot,
    subject: props.subject,
  })
  return (
    <Group
      title={t("connectors.access.title")}
      marks={{ "data-dshb-connector-grant": connector.id }}
    >
      {access.accounts.map((account) => (
        <Row
          key={account.connectionId}
          label={account.email ?? account.label}
          meta={t("connectors.access.missing", { connector: connector.name })}
          trailing={
            <Button
              variant="row"
              disabled={action.busy || oauth.starting}
              onClick={() =>
                void action.run(() => oauth.start(grantAccessRequestOf(connector.id, account)))
              }
              marks={{ "data-dshb-connector-grant-start": account.connectionId }}
            >
              {t("connectors.access.give")}
            </Button>
          }
        />
      ))}
      <AttemptRow t={t} text={text} attempt={oauth.attempt} />
      <BlockedSignInLink t={t} provider={provider} link={oauth.link} />
      {action.error !== null && (
        <Row
          label={<span className="dshb-ui-error">{action.error}</span>}
          marks={{ "data-dshb-connector-grant-error": "" }}
        />
      )}
    </Group>
  )
}
