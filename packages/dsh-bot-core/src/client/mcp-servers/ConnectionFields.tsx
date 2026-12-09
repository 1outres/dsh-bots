import type { Translate } from "../types"
import { Row, Segmented, TextInput } from "../ui"
import {
  MCP_AUTH_KINDS,
  MCP_HEADER_KINDS,
  MCP_TRANSPORT_KINDS,
  type McpConnectionDraft,
  scopesBlock,
} from "./draft"
import { LinesRow } from "./LinesRow"
import { StdioFields } from "./StdioFields"
import { AUTH_LABEL, HEADER_LABEL, TRANSPORT_LABEL } from "./view"

export interface ConnectionFieldsProps {
  readonly t: Translate
  readonly draft: McpConnectionDraft
  readonly busy: boolean
  onChange(change: Partial<McpConnectionDraft>): void
}

export function ConnectionFields({ t, draft, busy, onChange }: ConnectionFieldsProps) {
  return (
    <>
      <Row
        label={t("mcp.field.transport")}
        trailing={
          <Segmented
            label={t("mcp.field.transport")}
            value={draft.transport}
            choices={MCP_TRANSPORT_KINDS.map((kind) => ({
              value: kind,
              label: t(TRANSPORT_LABEL[kind]),
            }))}
            disabled={busy}
            onChange={(transport) => onChange({ transport })}
            marks={{ "data-dshb-mcp-field": "transport" }}
          />
        }
      />
      <TransportFields t={t} draft={draft} busy={busy} onChange={onChange} />
      {draft.transport === "http" && (
        <>
          <Row
            label={t("mcp.field.auth")}
            trailing={
              <Segmented
                label={t("mcp.field.auth")}
                value={draft.auth}
                choices={MCP_AUTH_KINDS.map((kind) => ({
                  value: kind,
                  label: t(AUTH_LABEL[kind]),
                }))}
                disabled={busy}
                onChange={(auth) => onChange({ auth })}
                marks={{ "data-dshb-mcp-field": "auth" }}
              />
            }
          />
          <AuthFields t={t} draft={draft} busy={busy} onChange={onChange} />
        </>
      )}
    </>
  )
}

function TransportFields({ t, draft, busy, onChange }: ConnectionFieldsProps) {
  switch (draft.transport) {
    case "http":
      return (
        <Row
          label={t("mcp.field.url")}
          trailing={
            <TextInput
              value={draft.url}
              label={t("mcp.field.url")}
              placeholder="https://"
              disabled={busy}
              onChange={(url) => onChange({ url })}
              marks={{ "data-dshb-mcp-field": "url" }}
            />
          }
        />
      )
    case "stdio":
      return <StdioFields t={t} draft={draft} busy={busy} onChange={onChange} />
  }
}

function AuthFields({ t, draft, busy, onChange }: ConnectionFieldsProps) {
  switch (draft.auth) {
    case "none":
      return null
    case "oauth":
      return (
        <LinesRow
          t={t}
          label={t("mcp.field.scopes")}
          value={draft.scopes}
          problem={scopesBlock(draft.scopes)}
          busy={busy}
          marks={{ "data-dshb-mcp-field": "scopes" }}
          onChange={(scopes) => onChange({ scopes })}
        />
      )
    case "header":
      return (
        <>
          <Row
            label={t("mcp.field.header")}
            trailing={
              <Segmented
                label={t("mcp.field.header")}
                value={draft.header}
                choices={MCP_HEADER_KINDS.map((kind) => ({
                  value: kind,
                  label: t(HEADER_LABEL[kind]),
                }))}
                disabled={busy}
                onChange={(header) => onChange({ header })}
                marks={{ "data-dshb-mcp-field": "header" }}
              />
            }
          />
          {draft.header === "header" && (
            <Row
              label={t("mcp.field.headerName")}
              trailing={
                <TextInput
                  value={draft.headerName}
                  label={t("mcp.field.headerName")}
                  placeholder="X-Api-Key"
                  disabled={busy}
                  onChange={(headerName) => onChange({ headerName })}
                  marks={{ "data-dshb-mcp-field": "headerName" }}
                />
              }
            />
          )}
        </>
      )
  }
}
