import type {
  ConnectorSettingField,
  ConnectorSettingIssue,
  ConnectorText,
} from "../../shared/connectors"
import { checkTyped, type SettingEdit, typedOf } from "../connector-form"
import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import { Row, Select, Switch, TextFieldRow } from "../ui"
import type { ConnectorSaves } from "./connector-saves"

const ISSUE_KEY: Readonly<Record<ConnectorSettingIssue["kind"], MessageKey>> = {
  type: "connectors.issue.type",
  choice: "connectors.issue.choice",
  range: "connectors.issue.range",
  length: "connectors.issue.length",
  format: "connectors.issue.format",
}

const issueText = (t: Translate, issue: ConnectorSettingIssue): string =>
  issue.kind === "range"
    ? t(ISSUE_KEY.range, { min: issue.min, max: issue.max })
    : issue.kind === "length"
      ? t(ISSUE_KEY.length, { max: issue.max })
      : t(ISSUE_KEY[issue.kind])

export function SettingRow(props: {
  readonly t: Translate
  text(text: ConnectorText): string
  readonly field: ConnectorSettingField
  readonly value: string | number | boolean | undefined
  readonly saves: ConnectorSaves<SettingEdit>
}) {
  const { t, text, field, value, saves } = props
  const label = text(field.label)
  const description = field.description === undefined ? undefined : text(field.description)
  const marks = { "data-dshb-connector-field": field.key }
  switch (field.kind) {
    case "toggle":
      return (
        <Row
          label={label}
          description={description}
          trailing={
            <Switch
              checked={value === true}
              label={label}
              onChange={(checked) => saves.pick({ kind: "value", key: field.key, value: checked })}
              marks={marks}
            />
          }
        />
      )
    case "choice":
      return (
        <Row
          label={label}
          description={description}
          trailing={
            <Select
              value={typedOf(value)}
              choices={field.options.map((option) => ({
                value: option.value,
                label: text(option.label),
              }))}
              label={label}
              onChange={(picked) => saves.pick({ kind: "value", key: field.key, value: picked })}
              marks={marks}
            />
          }
        />
      )
    case "integer":
    case "text":
      return (
        <TextFieldRow
          label={label}
          value={typedOf(value)}
          meta={
            field.kind === "integer"
              ? t("connectors.range", { min: field.min, max: field.max })
              : undefined
          }
          maxLength={field.kind === "text" ? field.maxLength : undefined}
          validate={(typed) => {
            const checked = checkTyped(field, typed)
            return checked.ok ? null : issueText(t, checked.issue)
          }}
          commit={(typed) => {
            const checked = checkTyped(field, typed)
            if (!checked.ok) throw new Error("bot-core: committed an invalid value")
            return saves.save({ kind: "value", key: field.key, value: checked.value })
          }}
          marks={marks}
        />
      )
  }
}
