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
import { ConnectionsError, type ConnectionsFeed } from "../connections-model"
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
  Switch,
} from "../ui"
import type { PillTone } from "../ui/StatusPill"
import { AccountRow } from "./AccountRow"
import {
  type AddAccountRequest,
  addAccountBlocked,
  initialGrants,
  signInRequestOf,
} from "./add-account"
import { type AccountAssignment, ASSIGN_LABEL, signInSubjectOf } from "./assignment"
import { isLive } from "./attempt-state"
import { CredentialForm } from "./CredentialForm"
import { type CredentialTarget, credentialDraftOf, credentialTargetKey } from "./credential-form"
import { useManagedSignIn } from "./managed-sign-in"
import { useSignIn } from "./sign-in"
import { SignInSeat } from "./sign-in-slot"
import { signInOwner } from "./sign-in-ui"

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

const ATTEMPT: Readonly<
  Record<
    ConnectionAttemptView["state"]["kind"],
    { readonly tone: PillTone; readonly label: MessageKey; readonly state: MessageKey }
  >
> = {
  waiting: {
    tone: "busy",
    label: "connections.attempt.waiting",
    state: "connections.attempt.state.waiting",
  },
  exchanging: {
    tone: "busy",
    label: "connections.attempt.exchanging",
    state: "connections.attempt.state.exchanging",
  },
  step: {
    tone: "busy",
    label: "connections.attempt.step",
    state: "connections.attempt.state.step",
  },
  submitting: {
    tone: "busy",
    label: "connections.attempt.submitting",
    state: "connections.attempt.state.submitting",
  },
  connected: {
    tone: "success",
    label: "connections.attempt.connected",
    state: "connections.attempt.state.connected",
  },
  failed: {
    tone: "danger",
    label: "connections.attempt.failed",
    state: "connections.attempt.state.failed",
  },
  cancelled: {
    tone: "idle",
    label: "connections.attempt.cancelled",
    state: "connections.attempt.state.cancelled",
  },
}

export interface AttemptLook {
  readonly label: string
  readonly tone: PillTone
  readonly state: string
}

export function attemptLook(
  t: Translate,
  text: (value: ConnectorText) => string,
  state: ConnectionAttemptView["state"],
  managedFailure?: ConnectorText,
): AttemptLook {
  const look = ATTEMPT[state.kind]
  return {
    label:
      state.kind === "failed"
        ? t(look.label, { reason: text(managedFailure ?? state.reason) })
        : t(look.label),
    tone: look.tone,
    state: t(look.state),
  }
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

export function accountsFailureText(
  t: Translate,
  text: (text: ConnectorText) => string,
  cause: unknown,
): string {
  return cause instanceof ConnectionsError && cause.failure.kind === "check"
    ? text(cause.failure.reason)
    : failureText(t, cause)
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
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

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
    } catch (cause) {
      setError(accountsFailureText(t, text, cause))
    } finally {
      setBusy(false)
    }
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
      case "oauth":
        return run(() =>
          oauth.start({
            services:
              connection.services.length > 0
                ? connection.services
                : provider.services.map((service) => service.connectorId),
            connectionId: connection.id,
          }),
        )
      case "managed":
        return run(() => managed.begin({ connectionId: connection.id }))
      case "credential":
      case "secret": {
        const method = keyMethodOf(provider.method)
        if (method === undefined) {
          setError(t("connections.credential.kindChanged", { provider: provider.name }))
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
        {attempt !== undefined && attempt.state.kind !== "connected" && (
          <Row
            label={attemptLook(t, text, attempt.state, managedFailure).label}
            trailing={
              <StatusPill
                tone={attemptLook(t, text, attempt.state, managedFailure).tone}
                label={attemptLook(t, text, attempt.state, managedFailure).state}
              />
            }
            marks={{ "data-dshb-connections-attempt": attempt.state.kind }}
          />
        )}
        {provider.method.kind === "oauth" && oauth.link !== undefined && (
          <LinkRow
            label={t("connections.connect.link", { provider: provider.name })}
            meta={t("connections.connect.blocked")}
            href={oauth.link}
          />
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
  return (
    <>
      {provider.services.map((service) => (
        <Row
          key={service.connectorId}
          label={service.name}
          trailing={
            <Switch
              checked={services.includes(service.connectorId)}
              label={t("connections.connect.grant", { service: service.name })}
              disabled={busy}
              onChange={(granted) =>
                setServices(
                  granted
                    ? [...services, service.connectorId]
                    : services.filter((item) => item !== service.connectorId),
                )
              }
              marks={{ "data-dshb-connect-service": service.connectorId }}
            />
          }
        />
      ))}
      <Row
        label={
          provider.identity === "named"
            ? t("connections.credential.name")
            : t("connections.connect.label")
        }
        trailing={
          <span className="dshb-ui-field">
            <input
              className="dshb-ui-field-input"
              aria-label={
                provider.identity === "named"
                  ? t("connections.credential.name")
                  : t("connections.connect.label")
              }
              placeholder={
                provider.identity === "named"
                  ? undefined
                  : t("connections.connect.labelPlaceholder")
              }
              maxLength={MAX_CONNECTION_LABEL}
              value={label}
              disabled={busy}
              onChange={(event) => setLabel(event.currentTarget.value)}
            />
          </span>
        }
      />
      <div className="dshb-ui-row dshb-connect-actions" data-kind="plain">
        <Button variant="secondary" disabled={busy} onClick={props.onCancel}>
          {t("form.cancel")}
        </Button>
        <Button
          variant="primary"
          disabled={busy || addAccountBlocked(provider, services, label)}
          onClick={() => props.onStart(signInRequestOf(services, label))}
          marks={{ "data-dshb-connect": "" }}
        >
          {busy
            ? t("connections.connect.starting")
            : t(props.startLabel, { provider: provider.name })}
        </Button>
      </div>
    </>
  )
}
