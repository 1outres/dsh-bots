import { useState } from "react"
import {
  type ConnectionProviderView,
  type CredentialConnectRequest,
  type CredentialField,
  type CredentialServerRule,
  type KeyMethodView,
  MAX_CONNECTION_LABEL,
} from "../../shared/connections"
import type { ConnectorSubject, ConnectorText } from "../../shared/connectors"
import type { Translate } from "../types"
import {
  Button,
  Code,
  Group,
  NoteRow,
  Row,
  type RowDetailProps,
  SecretInput,
  Switch,
  TextInput,
} from "../ui"
import {
  type CredentialDraft,
  type CredentialFormBlock,
  type CredentialFormRules,
  type CredentialTarget,
  credentialConsentNeeded,
  credentialFormBlock,
  credentialRequestOf,
  draftValue,
} from "./credential-form"

export interface CredentialFormProps {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly method: KeyMethodView
  readonly target: CredentialTarget
  readonly initial: CredentialDraft
  readonly busy: boolean
  readonly subject?: ConnectorSubject
  text(text: ConnectorText): string
  onCancel(): void
  onSubmit(request: CredentialConnectRequest): void
}

function blockText(
  t: Translate,
  text: (text: ConnectorText) => string,
  server: CredentialServerRule,
  block: CredentialFormBlock,
): string {
  switch (block.kind) {
    case "server":
      return t("connections.credential.block.server", {
        server: server.kind === "asked" ? text(server.label) : server.url,
      })
    case "name":
      return t("connections.credential.block.name")
    case "missing":
      return t("connections.credential.block.missing", { field: text(block.field.label) })
    case "pattern":
      return t("connections.credential.block.pattern", { field: text(block.field.label) })
    case "consent":
      return t("connections.credential.block.consent")
    case "services":
      return t("connections.credential.block.services")
  }
}

export function CredentialForm(props: CredentialFormProps) {
  const { t, provider, method, target, busy, text } = props
  const [draft, setDraft] = useState<CredentialDraft>(props.initial)
  const { fields } = method
  const secret = method.kind === "secret"
  const fixedServer =
    method.kind === "credential" && method.server.kind === "fixed" ? method.server.url : undefined
  const askedServer =
    method.kind === "credential" && method.server.kind === "asked" ? method.server : undefined
  const rules: CredentialFormRules = {
    ...(provider.identity === undefined ? {} : { identity: provider.identity }),
    ...(fixedServer === undefined ? {} : { fixedServer }),
    ...(secret ? { secret: true as const } : {}),
  }
  const change = (next: Partial<CredentialDraft>) =>
    setDraft((current) => ({ ...current, ...next }))
  const setValue = (key: string, value: string) =>
    setDraft((current) => ({ ...current, values: { ...current.values, [key]: value } }))
  const plain = credentialConsentNeeded(draft, target, fixedServer, secret)
  const block = credentialFormBlock(draft, fields, target, rules)
  const helpOf = (help: ConnectorText | undefined): RowDetailProps =>
    help === undefined ? {} : { detail: text(help) }
  const actions = (
    <>
      <Button variant="row" disabled={busy} onClick={props.onCancel}>
        {t("form.cancel")}
      </Button>
      <Button
        variant="row"
        disabled={busy || block !== undefined}
        onClick={() =>
          props.onSubmit(credentialRequestOf(draft, provider.id, target, props.subject, rules))
        }
        marks={{ "data-dshb-credential-connect": provider.id }}
      >
        {busy ? t("connections.credential.checking") : t("connections.credential.connect")}
      </Button>
    </>
  )
  const title =
    target.kind === "new"
      ? t("connections.credential.title", { provider: provider.name })
      : t("connections.credential.again", { account: target.connection.label })
  return (
    <Group title={title} marks={{ "data-dshb-credential-form": provider.id }}>
      {method.kind === "credential" &&
        (target.kind === "new" ? (
          askedServer === undefined ? (
            <Row
              label={t("connections.credential.server")}
              trailing={<Code>{fixedServer ?? ""}</Code>}
              marks={{ "data-dshb-credential-server-fixed": "" }}
            />
          ) : (
            <Row
              label={text(askedServer.label)}
              {...helpOf(askedServer.help)}
              trailing={
                <TextInput
                  value={draft.server}
                  onChange={(value) => change({ server: value })}
                  label={text(askedServer.label)}
                  placeholder={askedServer.example}
                  disabled={busy}
                  marks={{ "data-dshb-credential-server-input": "" }}
                />
              }
            />
          )
        ) : (
          <Row
            label={
              askedServer === undefined
                ? t("connections.credential.server")
                : text(askedServer.label)
            }
            trailing={
              <Code>
                {target.connection.method === "credential" ? target.connection.server : ""}
              </Code>
            }
            marks={{ "data-dshb-credential-server-fixed": "" }}
          />
        ))}
      {plain && (
        <Row
          label={t("connections.credential.plainHttp.consent")}
          detail={t("connections.credential.plainHttp.note")}
          detailTone="warning"
          trailing={
            <Switch
              checked={draft.consent}
              label={t("connections.credential.plainHttp.consent")}
              disabled={busy}
              onChange={(consent) => change({ consent })}
              marks={{ "data-dshb-credential-consent": "" }}
            />
          }
        />
      )}
      {fields.map((field) => (
        <Row
          key={field.key}
          label={text(field.label)}
          {...helpOf(field.help)}
          trailing={
            <FieldInput
              t={t}
              field={field}
              value={draftValue(draft, field.key)}
              label={text(field.label)}
              busy={busy}
              onChange={(value) => setValue(field.key, value)}
            />
          }
        />
      ))}
      {target.kind === "new" && (
        <>
          <Row
            label={
              provider.identity === "named"
                ? t("connections.credential.name")
                : t("connections.connect.label")
            }
            trailing={
              <TextInput
                value={draft.label}
                onChange={(label) => change({ label })}
                label={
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
                disabled={busy}
                marks={{ "data-dshb-credential-name": "" }}
              />
            }
          />
          {provider.services.map((service) => (
            <Row
              key={service.connectorId}
              label={service.name}
              trailing={
                <Switch
                  checked={draft.services.includes(service.connectorId)}
                  label={t("connections.connect.grant", { service: service.name })}
                  disabled={busy}
                  onChange={(granted) =>
                    change({
                      services: granted
                        ? [...draft.services, service.connectorId]
                        : draft.services.filter((item) => item !== service.connectorId),
                    })
                  }
                  marks={{ "data-dshb-connect-service": service.connectorId }}
                />
              }
            />
          ))}
        </>
      )}
      {block === undefined ? (
        <Row label="" trailing={actions} />
      ) : (
        <NoteRow
          text={blockText(
            t,
            text,
            method.kind === "credential" ? method.server : { kind: "fixed", url: "" },
            block,
          )}
          tone={block.kind === "pattern" ? "danger" : undefined}
          marks={{ "data-dshb-credential-block": block.kind }}
          trailing={actions}
        />
      )}
    </Group>
  )
}

function FieldInput(props: {
  readonly t: Translate
  readonly field: CredentialField
  readonly value: string
  readonly label: string
  readonly busy: boolean
  onChange(value: string): void
}) {
  const { t, field, value, label, busy, onChange } = props
  const marks = { "data-dshb-credential-field": field.key }
  switch (field.kind) {
    case "secret":
      return (
        <SecretInput
          value={value}
          onChange={onChange}
          label={label}
          maxLength={field.maxLength}
          disabled={busy}
          marks={marks}
        />
      )
    case "text":
      return (
        <TextInput
          value={value}
          onChange={onChange}
          label={label}
          maxLength={field.maxLength}
          disabled={busy}
          placeholder={field.required ? undefined : t("connections.connect.labelPlaceholder")}
          marks={marks}
        />
      )
  }
}
