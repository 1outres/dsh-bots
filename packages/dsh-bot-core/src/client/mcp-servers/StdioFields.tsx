import type { Translate } from "../types"
import { Row, TextInput } from "../ui"
import { type McpConnectionDraft, type McpDraftBlock, stdioProblemsOf } from "./draft"
import { LinesRow } from "./LinesRow"
import { blockText } from "./view"

export interface StdioFieldsProps {
  readonly t: Translate
  readonly draft: McpConnectionDraft
  readonly busy: boolean
  onChange(change: Partial<McpConnectionDraft>): void
}

export function StdioFields({ t, draft, busy, onChange }: StdioFieldsProps) {
  const problems = stdioProblemsOf(draft)
  return (
    <>
      <LineRow
        t={t}
        label={t("mcp.field.command")}
        value={draft.command}
        problem={problems.command}
        placeholder="npx"
        busy={busy}
        field="command"
        onChange={(command) => onChange({ command })}
      />
      <LinesRow
        t={t}
        label={t("mcp.field.args")}
        value={draft.args}
        problem={problems.args}
        placeholder={"-y\n@acme/mcp-server"}
        rows={3}
        busy={busy}
        marks={{ "data-dshb-mcp-field": "args" }}
        onChange={(args) => onChange({ args })}
      />
      <LineRow
        t={t}
        label={t("mcp.field.cwd")}
        value={draft.cwd}
        problem={problems.cwd}
        placeholder="/home/bot"
        busy={busy}
        field="cwd"
        onChange={(cwd) => onChange({ cwd })}
      />
      <LinesRow
        t={t}
        label={t("mcp.field.env")}
        value={draft.env}
        problem={problems.env}
        placeholder="NAME=value"
        rows={3}
        busy={busy}
        marks={{ "data-dshb-mcp-field": "env" }}
        onChange={(env) => onChange({ env })}
      />
      <LinesRow
        t={t}
        label={t("mcp.field.accountEnv")}
        value={draft.accountEnv}
        problem={problems.accountEnv}
        placeholder="API_TOKEN"
        rows={2}
        busy={busy}
        marks={{ "data-dshb-mcp-field": "accountEnv" }}
        onChange={(accountEnv) => onChange({ accountEnv })}
      />
      <LinesRow
        t={t}
        label={t("mcp.field.setup")}
        value={draft.setup}
        problem={problems.setup}
        placeholder="npm install -g @acme/mcp-server"
        rows={4}
        busy={busy}
        marks={{ "data-dshb-mcp-field": "setup" }}
        onChange={(setup) => onChange({ setup })}
      />
    </>
  )
}

function LineRow(props: {
  readonly t: Translate
  readonly label: string
  readonly value: string
  readonly problem: McpDraftBlock | undefined
  readonly placeholder: string
  readonly busy: boolean
  readonly field: "command" | "cwd"
  onChange(value: string): void
}) {
  const { t, label, problem } = props
  const input = (
    <TextInput
      value={props.value}
      label={label}
      placeholder={props.placeholder}
      disabled={props.busy}
      onChange={props.onChange}
      marks={{ "data-dshb-mcp-field": props.field }}
    />
  )
  return problem === undefined ? (
    <Row label={label} trailing={input} />
  ) : (
    <Row label={label} meta={blockText(t, problem)} metaTone="danger" trailing={input} />
  )
}
