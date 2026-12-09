import { useState } from "react"
import type { ConnectionView } from "../../shared/connections"
import {
  CONNECTOR_PERMISSIONS,
  type ConnectorPermission,
  type ConnectorText,
} from "../../shared/connectors"
import type { McpPinnedTool, McpServerView, McpToolDifference } from "../../shared/mcp-servers"
import { useObservable } from "../hooks"
import type { Observable } from "../observable"
import { PERMISSION_LABEL } from "../settings/permission-label"
import type { Translate } from "../types"
import { Button, Group, NoteRow, Row, Segmented, Select, Tag } from "../ui"
import type { McpServerActions } from "./actions"
import { loadMissingOf, loadPlaceOf, loadPlanOf, type McpLoadPick } from "./load"
import type { McpLoadBot } from "./load-bots"
import { problemOf } from "./oauth"
import {
  chooseTool,
  initialToolChoices,
  type McpToolChoices,
  type McpToolRow,
  pinPermissionsOf,
  toolChoicesKey,
  toolRowsOf,
  toolsStageOf,
} from "./tools"
import { DIFFERENCE_LABEL, LOAD_MISSING_LABEL } from "./view"

export interface ToolsGroupProps {
  readonly t: Translate
  readonly server: McpServerView
  readonly accounts: readonly ConnectionView[]
  readonly loadBots: Observable<readonly McpLoadBot[]>
  readonly actions: Pick<McpServerActions, "loadTools" | "pin" | "setDefaultPermission">
  text(text: ConnectorText): string
}

export function ToolsGroup(props: ToolsGroupProps) {
  const { t, server, actions } = props
  const stage = toolsStageOf(server)
  switch (stage.kind) {
    case "load":
      return (
        <Group title={t("mcp.tools")} marks={{ "data-dshb-mcp-tools": stage.kind }}>
          <LoadRow {...props} />
          <ProblemRow {...props} />
        </Group>
      )
    case "review":
      return <ChoosingTools key={toolChoicesKey(stage.loaded)} {...props} loaded={stage.loaded} />
    case "accept":
      return (
        <>
          <DifferencesGroup t={t} differences={stage.differences} />
          <ChoosingTools key={toolChoicesKey(stage.loaded)} {...props} loaded={stage.loaded} />
        </>
      )
    case "active":
      return (
        <Group title={t("mcp.tools")} marks={{ "data-dshb-mcp-tools": stage.kind }}>
          <ToolRows
            t={t}
            rows={toolRowsOf(stage.tools, {})}
            onChoose={(mcpName, permission) =>
              void actions.setDefaultPermission(server.id, mcpName, permission)
            }
          />
        </Group>
      )
  }
}

function ChoosingTools(props: ToolsGroupProps & { readonly loaded: readonly McpPinnedTool[] }) {
  const { t, server, actions, loaded } = props
  const [choices, setChoices] = useState<McpToolChoices>(() => initialToolChoices(loaded))
  const [busy, setBusy] = useState(false)
  const pin = async () => {
    setBusy(true)
    try {
      await actions.pin(server.id, pinPermissionsOf(loaded, choices))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Group title={t("mcp.tools")} marks={{ "data-dshb-mcp-tools": "choosing" }}>
      <LoadRow {...props} />
      <ProblemRow {...props} />
      <ToolRows
        t={t}
        rows={toolRowsOf(loaded, choices)}
        disabled={busy}
        onChoose={(mcpName, permission) => setChoices(chooseTool(choices, mcpName, permission))}
      />
      <Row
        label=""
        trailing={
          <Button
            variant="row"
            disabled={busy}
            onClick={() => void pin()}
            marks={{ "data-dshb-mcp-pin": "" }}
          >
            {busy ? t("mcp.saving") : t("mcp.tools.pin")}
          </Button>
        }
      />
    </Group>
  )
}

function LoadRow(props: ToolsGroupProps) {
  switch (loadPlaceOf(props.server)) {
    case "host":
    case "account":
      return <LoadControls {...props} bots={[]} />
    case "bot":
      return <BotLoadRow {...props} />
  }
}

function BotLoadRow(props: ToolsGroupProps) {
  const bots = useObservable(props.loadBots)
  return <LoadControls {...props} bots={bots} />
}

function LoadControls(props: ToolsGroupProps & { readonly bots: readonly McpLoadBot[] }) {
  const { t, server, actions } = props
  const [pick, setPick] = useState<McpLoadPick>({})
  const [busy, setBusy] = useState(false)
  const plan = loadPlanOf(server, { bots: props.bots, accounts: props.accounts }, pick)
  const { source } = plan
  const missing = loadMissingOf(plan)
  const load = async () => {
    if (source === undefined) return
    setBusy(true)
    try {
      await actions.loadTools(server.id, source)
    } finally {
      setBusy(false)
    }
  }
  const label = server.loaded === undefined ? t("mcp.tools.load") : t("mcp.tools.reload")
  const trailing = (
    <>
      {plan.place === "bot" && plan.botId !== undefined && (
        <Select
          label={t("mcp.tools.bot")}
          value={plan.botId}
          choices={plan.bots.map((bot) => ({ value: bot.id, label: bot.name }))}
          disabled={busy}
          onChange={(botId) => setPick({ ...pick, botId })}
          marks={{ "data-dshb-mcp-bot": "" }}
        />
      )}
      {plan.place !== "host" && plan.accounts !== undefined && plan.connectionId !== undefined && (
        <Select
          label={t("mcp.tools.account")}
          value={plan.connectionId}
          choices={plan.accounts.map((account) => ({ value: account.id, label: account.label }))}
          disabled={busy}
          onChange={(connectionId) => setPick({ ...pick, connectionId })}
          marks={{ "data-dshb-mcp-account": "" }}
        />
      )}
      <Button
        variant="row"
        disabled={busy || source === undefined}
        onClick={() => void load()}
        marks={{ "data-dshb-mcp-load": "" }}
      >
        {busy ? t("mcp.tools.loading") : label}
      </Button>
    </>
  )
  return missing === undefined ? (
    <Row label={label} trailing={trailing} />
  ) : (
    <Row label={label} meta={t(LOAD_MISSING_LABEL[missing])} trailing={trailing} />
  )
}

function ProblemRow({ server, text }: ToolsGroupProps) {
  const problem = problemOf(server, "tools")
  if (problem === undefined) return null
  return <NoteRow text={text(problem)} tone="danger" marks={{ "data-dshb-mcp-problem": "" }} />
}

type ChooseTool = (mcpName: string, permission: ConnectorPermission) => void

function ToolRows(props: {
  readonly t: Translate
  readonly rows: readonly McpToolRow[]
  readonly disabled?: boolean
  readonly onChoose: ChooseTool
}) {
  const { t, rows } = props
  if (rows.length === 0) return <Row label={t("mcp.tools.none")} />
  return (
    <>
      {rows.map((row) => (
        <ToolRowView
          key={row.mcpName}
          t={t}
          row={row}
          disabled={props.disabled}
          onChoose={props.onChoose}
        />
      ))}
    </>
  )
}

function ToolRowView(props: {
  readonly t: Translate
  readonly row: McpToolRow
  readonly disabled: boolean | undefined
  readonly onChoose: ChooseTool
}) {
  const { t, row } = props
  switch (row.kind) {
    case "unusable":
      return (
        <Row
          label={row.label}
          meta={row.reason}
          metaTone="danger"
          density="compact"
          marks={{ "data-dshb-mcp-tool": row.mcpName }}
        />
      )
    case "usable":
      return (
        <Row
          label={row.label}
          meta={row.original}
          density="compact"
          marks={{ "data-dshb-mcp-tool": row.mcpName }}
          trailing={
            <Segmented
              label={t("mcp.tools.permission", { tool: row.label })}
              value={row.permission}
              choices={CONNECTOR_PERMISSIONS.map((permission) => ({
                value: permission,
                label: t(PERMISSION_LABEL[permission]),
              }))}
              disabled={props.disabled}
              onChange={(permission) => props.onChoose(row.mcpName, permission)}
              marks={{ "data-dshb-mcp-permission": row.mcpName }}
            />
          }
        />
      )
  }
}

function DifferencesGroup(props: {
  readonly t: Translate
  readonly differences: readonly McpToolDifference[]
}) {
  const { t, differences } = props
  return (
    <Group title={t("mcp.changes")} marks={{ "data-dshb-mcp-differences": "" }}>
      {differences.map((difference) => (
        <Row
          key={`${difference.kind}:${difference.mcpName}`}
          label={difference.mcpName}
          density="compact"
          trailing={<Tag>{t(DIFFERENCE_LABEL[difference.kind])}</Tag>}
          marks={{ "data-dshb-mcp-difference": difference.mcpName }}
        />
      ))}
    </Group>
  )
}
