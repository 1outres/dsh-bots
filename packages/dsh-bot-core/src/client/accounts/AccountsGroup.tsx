import { useMemo, useState } from "react"
import type { BotView } from "../../shared/bots"
import type {
  BotConnectionsSnapshot,
  ConnectionAttemptView,
  ConnectionProviderView,
  ConnectionView,
} from "../../shared/connections"
import { MAX_CONNECTION_LABEL } from "../../shared/connections"
import type { ConnectorText } from "../../shared/connectors"
import type { ConnectionsFeed } from "../connections-model"
import { accountLabel, providerReady } from "../connections-view"
import type { MessageKey } from "../i18n"
import { localeFormat } from "../locale-format"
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
import { isLive } from "./attempt-state"
import { useManagedSignIn } from "./managed-sign-in"
import { useSignIn } from "./sign-in"
import { SignInSeat } from "./sign-in-slot"
import { signInOwner } from "./sign-in-ui"

export interface AccountsGroupProps {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly snapshot: BotConnectionsSnapshot
  readonly connections: ConnectionsFeed
  readonly confirm: FrameSectionProps["confirm"]
  readonly bot?: BotView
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

export function AccountsGroup({
  t,
  provider,
  snapshot,
  connections,
  confirm,
  bot,
  text,
}: AccountsGroupProps) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const botId = bot === undefined ? {} : { botId: bot.id }
  const oauth = useSignIn({ provider, connections, snapshot, ...botId })
  const managed = useManagedSignIn({ provider, connections, snapshot, ...botId })
  const managedFailure =
    managed.detail?.attempt.state.kind === "failed"
      ? managed.detail.attempt.state.reason
      : undefined
  const mine = snapshot.connections.filter((connection) => connection.provider === provider.id)
  const accounts =
    bot === undefined
      ? mine
      : [
          ...mine.filter((connection) => connection.bots.includes(bot.id)),
          ...mine.filter((connection) => !connection.bots.includes(bot.id)),
        ]

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await work()
    } catch (cause) {
      setError(failureText(t, cause))
    } finally {
      setBusy(false)
    }
  }
  const add = (request: { readonly services: readonly string[]; readonly label?: string }) =>
    run(() => (provider.method.kind === "oauth" ? oauth.start(request) : managed.begin(request)))
  const signInAgain = (connection: ConnectionView) =>
    run(() =>
      provider.method.kind === "oauth"
        ? oauth.start({
            services:
              connection.services.length > 0
                ? connection.services
                : provider.services.map((service) => service.connectorId),
            connectionId: connection.id,
          })
        : managed.begin({ connectionId: connection.id }),
    )
  const removals = snapshot.removals.filter((removal) => removal.provider === provider.id)
  const disconnect = (connection: ConnectionView) =>
    run(async () => {
      const confirmed = await confirm({
        title: t("connections.confirm.disconnect.title", { account: accountLabel(connection) }),
        description: localeFormat(t).count(
          "connections.confirm.disconnect.description",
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
  const attempt = provider.method.kind === "oauth" ? oauth.attempt : managed.attempt
  return (
    <>
      <Group title={t("connections.group")} marks={{ "data-dshb-connections": provider.id }}>
        {accounts.length === 0 && (
          <Row label={t("connections.none")} marks={{ "data-dshb-connections-none": "" }} />
        )}
        {accounts.map((connection) => (
          <AccountRow
            key={connection.id}
            t={t}
            connection={connection}
            busy={busy}
            {...(bot === undefined
              ? {}
              : {
                  assignment: {
                    assigned: connection.bots.includes(bot.id),
                    onChange: (assigned: boolean) =>
                      void run(() => connections.assign(bot.id, connection.id, assigned)),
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
        {bot !== undefined && providerReady(provider) && !adding && (
          <AddRow
            label={t("connections.add")}
            disabled={busy}
            onAdd={() => setAdding(true)}
            marks={{ "data-dshb-connections-add": "" }}
          />
        )}
      </Group>
      {adding && (
        <Group title={t("connections.add")} marks={{ "data-dshb-connections-adding": "" }}>
          <AddAccount
            t={t}
            provider={provider}
            busy={busy || oauth.starting}
            onCancel={() => setAdding(false)}
            onStart={(request) => void add(request).then(() => setAdding(false))}
          />
        </Group>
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
  readonly busy: boolean
  onCancel(): void
  onStart(request: { readonly services: readonly string[]; readonly label?: string }): void
}) {
  const { t, provider, busy } = props
  const [services, setServices] = useState<readonly string[]>(
    provider.services.map((service) => service.connectorId),
  )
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
        label={t("connections.connect.label")}
        trailing={
          <span className="dshb-ui-field">
            <input
              className="dshb-ui-field-input"
              aria-label={t("connections.connect.label")}
              placeholder={t("connections.connect.labelPlaceholder")}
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
          disabled={busy || services.length === 0}
          onClick={() =>
            props.onStart({ services, ...(label.trim() === "" ? {} : { label: label.trim() }) })
          }
          marks={{ "data-dshb-connect": "" }}
        >
          {busy
            ? t("connections.connect.starting")
            : t(
                provider.method.kind === "oauth"
                  ? "connections.connect.start"
                  : "connections.connect.begin",
                { provider: provider.name },
              )}
        </Button>
      </div>
    </>
  )
}
