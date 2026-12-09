import type { Translate } from "../types"
import { Button, type DataMarks, NoteRow, Row } from "../ui"
import type { McpDraftBlock } from "./draft"
import { blockText } from "./view"

export function FormActions(props: {
  readonly t: Translate
  readonly block: McpDraftBlock | undefined
  readonly busy: boolean
  readonly saveLabel: string
  readonly saveMarks: DataMarks
  onCancel(): void
  onSave(): void
}) {
  const { t, block, busy } = props
  const actions = (
    <>
      <Button variant="row" disabled={busy} onClick={props.onCancel}>
        {t("form.cancel")}
      </Button>
      <Button
        variant="row"
        disabled={busy || block !== undefined}
        onClick={props.onSave}
        marks={props.saveMarks}
      >
        {busy ? t("mcp.saving") : props.saveLabel}
      </Button>
    </>
  )
  return block === undefined ? (
    <Row label="" trailing={actions} />
  ) : (
    <NoteRow
      text={blockText(t, block)}
      trailing={actions}
      marks={{ "data-dshb-mcp-block": block.kind }}
    />
  )
}
