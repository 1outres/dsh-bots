import type { Translate } from "../types"
import { BlockRow, COMMITTED, type DataMarks, TextArea, useTextDraft } from "../ui"
import type { McpDraftBlock } from "./draft"
import { blockText } from "./view"

export function LinesRow(props: {
  readonly t: Translate
  readonly label: string
  readonly value: string
  readonly problem: McpDraftBlock | undefined
  readonly placeholder?: string
  readonly rows?: number
  readonly busy: boolean
  readonly marks: DataMarks
  onChange(value: string): void
}) {
  const { t, label, problem } = props
  const draft = useTextDraft({
    value: props.value,
    commit: async (text) => {
      props.onChange(text)
      return COMMITTED
    },
  })
  const area = (
    <TextArea
      draft={draft}
      label={label}
      placeholder={props.placeholder}
      rows={props.rows}
      flag={problem === undefined ? undefined : "danger"}
      disabled={props.busy}
      marks={props.marks}
    />
  )
  return problem === undefined ? (
    <BlockRow label={label}>{area}</BlockRow>
  ) : (
    <BlockRow label={label} meta={blockText(t, problem)} metaTone="danger">
      {area}
    </BlockRow>
  )
}
