import { type ReactNode, useMemo, useState } from "react"
import type {
  BotConnectionsSnapshot,
  ConnectionAttemptView,
  ConnectionMethod,
  ConnectionMethodView,
  ConnectionProviderView,
  ConnectionView,
  CredentialConnectRequest,
  KeyMethodView,
} from "../../shared/connections"
import { MAX_CONNECTION_LABEL } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import type { ConnectionsFeed } from "../connections-model"
import { accountLabel, providerReady } from "../connections-view"
import type { MessageKey } from "../i18n"
import { localeFormat, type PluralKey } from "../locale-format"
import { failureText } from "../settings/failure-text"
import type { FrameSectionProps } from "../settings-frame/sections"
import type { Translate } from "../types"
import {
  AddRow,
  Button,
  type CommitResult,
  commitWith,
  Group,
  LinkRow,
  Row,
  StatusPill,
} from "../ui"
import { AccountRow } from "./AccountRow"
import {
  type AddAccountRequest,
  addAccountBlocked,
  initialGrants,
  signInRequestOf,
  toggledService,
} from "./add-account"
import { type AccountAssignment, ASSIGN_LABEL, signInSubjectOf } from "./assignment"
import { AttemptRow, BlockedSignInLink } from "./attempt-rows"
import { isLive } from "./attempt-state"
import { CredentialForm } from "./CredentialForm"
import { type CredentialTarget, credentialDraftOf, credentialTargetKey } from "./credential-form"
import { useManagedSignIn } from "./managed-sign-in"
import { SignInAgainForm } from "./SignInAgainForm"
import { ConnectActions, ServiceRows } from "./service-form"
import { useSignIn } from "./sign-in"
import { type ServiceChoice, signInAgainOf } from "./sign-in-again"
import { SignInSeat } from "./sign-in-slot"
import { signInOwner } from "./sign-in-ui"
import { useAccountAction } from "./use-account-action"

export interface AccountsGroupProps {
  readonly t: Translate
  readonly title: string
  readonly tag?: ReactNode
  readonly provider: ConnectionProviderView
  readonly snapshot: BotConnectionsSnapshot
  readonly connections: ConnectionsFeed
  readonly confirm: FrameSectionProps["confirm"]
  readonly assignment?: AccountAssignment
  readonly addsWithoutAssignment?: boolean
  text(text: ConnectorText): string
}

type Adding =
  | {
      readonly kind: "sign-in"
      readonly label: MessageKey
      start(request: AddAccountRequest): Promise<unknown>
    }
  | {
      readonly kind: "key"
      readonly method: KeyMethodView
      readonly target: CredentialTarget
    }
  | {
      readonly kind: "again"
      readonly connection: ConnectionView
      readonly choices: readonly ServiceChoice[]
    }

export function disconnectDescriptionOf(method: ConnectionMethod): PluralKey {
  switch (method) {
    case "oauth":
    case "managed":
      return "connections.confirm.disconnect.description"
    case "credential":
    case "secret":
      return "connections.confirm.disconnect.key"
  }
}

function keyMethodOf(method: ConnectionMethodView): KeyMethodView | undefined {
  switch (method.kind) {
    case "oauth":
    case "managed":
      return undefined
    case "credential":
    case "secret":
      return method
  }
}

export function AccountsGroup({
  t,
  title,
  tag,
  provider,
  snapshot,
  connections,
  confirm,
  assignment,
  addsWithoutAssignment,
  text,
}: AccountsGroupProps) {
  const action = useAccountAction(t, text)
  const { busy, error, fail } = action
  const [notice, setNotice] = useState<string | null>(null)
  const [adding, setAdding] = useState<Adding | null>(null)
  const signIn = signInSubjectOf(assignment)
  const oauth = useSignIn({ provider, connections, snapshot, ...signIn })
  const managed = useManagedSignIn({ provider, connections, snapshot, ...signIn })
  const managedFailure =
    managed.detail?.attempt.state.kind === "failed"
      ? managed.detail.attempt.state.reason
      : undefined
  const accounts = snapshot.connections.filter((connection) => connection.provider === provider.id)

  const run = (work: () => Promise<unknown>) => {
    setNotice(null)
    return action.run(work)
  }
  const addingOf = (method: ConnectionMethodView): Adding => {
    switch (method.kind) {
      case "oauth":
        return {
          kind: "sign-in",
          label: "connections.connect.start",
          start: (request) => oauth.start(request),
        }
      case "managed":
        return {
          kind: "sign-in",
          label: "connections.connect.begin",
          start: (request) => managed.begin(request),
        }
      case "credential":
      case "secret":
        return { kind: "key", method, target: { kind: "new" } }
    }
  }
  const signInAgain = (connection: ConnectionView) => {
    switch (connection.method) {
      case "oauth": {
        const plan = signInAgainOf(provider, connection)
        if (plan.kind === "choose") {
          setAdding({ kind: "again", connection, choices: plan.choices })
          return
        }
        return run(() => oauth.start(plan.request))
      }
      case "managed":
        return run(() => managed.begin({ connectionId: connection.id }))
      case "credential":
      case "secret": {
        const method = keyMethodOf(provider.method)
        if (method === undefined) {
          fail(t("connections.credential.kindChanged", { provider: provider.name }))
          return
        }
        setAdding({ kind: "key", method, target: { kind: "again", connection } })
        return
      }
    }
  }
  const connectWithKey = (request: CredentialConnectRequest) =>
    run(async () => {
      await connections.connectCredential(request)
      setAdding(null)
    })
  const removals = snapshot.removals.filter((removal) => removal.provider === provider.id)
  const disconnect = (connection: ConnectionView) =>
    run(async () => {
      const confirmed = await confirm({
        title: t("connections.confirm.disconnect.title", { account: accountLabel(connection) }),
        description: localeFormat(t).count(
          disconnectDescriptionOf(connection.method),
          connection.bots.length,
          { provider: provider.name },
        ),
        confirm: t("connections.confirm.disconnect.accept"),
        tone: "danger",
      })
      if (!confirmed) return
      const removal = await connections.disconnect(connection.id)
      if (!removal.revoked) {
        setNotice(t("connections.removed.unconfirmed", { reason: removal.reason }))
      }
    })
  const rename = (connection: ConnectionView, label: string): Promise<CommitResult> =>
    commitWith(
      () => connections.rename(connection.id, label),
      (cause) => failureText(t, cause),
    )
  const attemptOf = (method: ConnectionMethodView): ConnectionAttemptView | undefined => {
    switch (method.kind) {
      case "oauth":
        return oauth.attempt
      case "managed":
        return managed.attempt
      case "credential":
      case "secret":
        return undefined
    }
  }
  const attempt = attemptOf(provider.method)
  const key = keyMethodOf(provider.method)
  const addable = assignment !== undefined || key !== undefined || addsWithoutAssignment === true
  return (
    <>
      <Group title={title} tag={tag} marks={{ "data-dshb-connections": provider.id }}>
        {accounts.length === 0 && (
          <Row label={t("connections.none")} marks={{ "data-dshb-connections-none": "" }} />
        )}
        {accounts.map((connection) => (
          <AccountRow
            key={connection.id}
            t={t}
            text={text}
            connection={connection}
            busy={busy}
            {...(assignment === undefined
              ? {}
              : {
                  assignment: {
                    assigned: assignment.assigned(connection),
                    label: t(ASSIGN_LABEL[assignment.subject.kind], { account: connection.label }),
                    onChange: (assigned: boolean) =>
                      void run(() => assignment.assign(connection.id, assigned)),
                  },
                })}
            rename={(label) => rename(connection, label)}
            signInAgain={() => void signInAgain(connection)}
            disconnect={() => void disconnect(connection)}
          />
        ))}
        <AttemptRow
          t={t}
          text={text}
          attempt={attempt}
          {...(managedFailure === undefined ? {} : { managedFailure })}
        />
        {provider.method.kind === "oauth" && (
          <BlockedSignInLink t={t} provider={provider} link={oauth.link} />
        )}
        {provider.method.kind === "managed" && managed.problem !== undefined && (
          <Row
            label={<span className="dshb-ui-error">{managed.problem}</span>}
            marks={{ "data-dshb-connections-attempt-error": "" }}
          />
        )}
        {removals.map((removal) => (
          <Row
            key={removal.connectionId}
            label={removal.label}
            meta={t("connections.removal.pending", { provider: provider.name })}
            description={removal.problem}
            trailing={<StatusPill tone="warning" label={t("connections.removal.state")} />}
            marks={{ "data-dshb-connections-removal": removal.connectionId }}
          />
        ))}
        {notice !== null && <Row label={notice} />}
        {error !== null && (
          <Row
            label={<span className="dshb-ui-error">{error}</span>}
            marks={{ "data-dshb-connections-error": "" }}
          />
        )}
        {key !== undefined && provider.guide !== undefined && (
          <LinkRow
            label={t("oauth.guide")}
            href={provider.guide}
            marks={{ "data-dshb-credential-guide": "" }}
          />
        )}
        {addable && providerReady(provider) && adding === null && (
          <AddRow
            label={t("connections.add")}
            disabled={busy}
            onAdd={() => setAdding(addingOf(provider.method))}
            marks={{ "data-dshb-connections-add": "" }}
          />
        )}
      </Group>
      {adding?.kind === "sign-in" && (
        <Group title={t("connections.add")} marks={{ "data-dshb-connections-adding": "" }}>
          <AddAccount
            t={t}
            provider={provider}
            startLabel={adding.label}
            busy={busy || oauth.starting}
            onCancel={() => setAdding(null)}
            onStart={(request) => void run(() => adding.start(request)).then(() => setAdding(null))}
          />
        </Group>
      )}
      {adding?.kind === "again" && (
        <Group
          title={t("connections.again.title", { account: accountLabel(adding.connection) })}
          marks={{ "data-dshb-connections-again": adding.connection.id }}
        >
          <SignInAgainForm
            key={adding.connection.id}
            t={t}
            provider={provider}
            connectionId={adding.connection.id}
            choices={adding.choices}
            busy={busy || oauth.starting}
            onCancel={() => setAdding(null)}
            onStart={(request) => void run(() => oauth.start(request)).then(() => setAdding(null))}
          />
        </Group>
      )}
      {adding?.kind === "key" && (
        <CredentialForm
          key={credentialTargetKey(adding.target)}
          t={t}
          provider={provider}
          method={adding.method}
          target={adding.target}
          initial={credentialDraftOf(provider, adding.target)}
          busy={busy}
          {...signIn}
          text={text}
          onCancel={() => setAdding(null)}
          onSubmit={(request) => void connectWithKey(request)}
        />
      )}
      {provider.method.kind === "managed" &&
        managed.attempt !== undefined &&
        isLive(managed.attempt) && (
          <ManagedSignInScreen t={t} provider={provider} signIn={managed} />
        )}
    </>
  )
}

function ManagedSignInScreen(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly signIn: ReturnType<typeof useManagedSignIn>
}) {
  const { t, provider, signIn } = props
  const owner = useMemo(
    () => signInOwner(provider, signIn),
    [provider, signIn.detail, signIn.begin, signIn.submit, signIn.cancel],
  )
  const live = signIn.attempt?.state.kind === "step" || signIn.attempt?.state.kind === "submitting"
  const fallback = useMemo(
    () => (
      <Row
        label={t("connections.signIn.missing", { provider: provider.name })}
        trailing={
          live ? (
            <Button
              variant="row"
              onClick={() => void signIn.cancel()}
              marks={{ "data-dshb-connections-sign-in-cancel": "" }}
            >
              {t("form.cancel")}
            </Button>
          ) : undefined
        }
        marks={{ "data-dshb-connections-sign-in-missing": "" }}
      />
    ),
    [t, provider.name, live, signIn.cancel],
  )
  return (
    <Group
      title={t("connections.signIn.title", { provider: provider.name })}
      marks={{ "data-dshb-connections-sign-in": provider.id }}
    >
      <SignInSeat owner={owner} fallback={fallback} />
    </Group>
  )
}

function AddAccount(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly startLabel: MessageKey
  readonly busy: boolean
  onCancel(): void
  onStart(request: AddAccountRequest): void
}) {
  const { t, provider, busy } = props
  const [services, setServices] = useState<readonly string[]>(() => initialGrants(provider))
  const [label, setLabel] = useState("")
  const named = provider.identity === "named"
  const labelText = named ? t("connections.credential.name") : t("connections.connect.label")
  return (
    <>
      <ServiceRows
        t={t}
        services={provider.services}
        selected={services}
        busy={busy}
        onToggle={(connectorId, granted) =>
          setServices(toggledService(services, connectorId, granted))
        }
      />
      <Row
        label={labelText}
        trailing={
          <span className="dshb-ui-field">
            <input
              className="dshb-ui-field-input"
              aria-label={labelText}
              placeholder={named ? undefined : t("connections.connect.labelPlaceholder")}
              maxLength={MAX_CONNECTION_LABEL}
              value={label}
              disabled={busy}
              onChange={(event) => setLabel(event.currentTarget.value)}
            />
          </span>
        }
      />
      <ConnectActions
        t={t}
        label={t(props.startLabel, { provider: provider.name })}
        busy={busy}
        blocked={addAccountBlocked(provider, services, label)}
        onCancel={props.onCancel}
        onStart={() => props.onStart(signInRequestOf(services, label))}
      />
    </>
  )
}
