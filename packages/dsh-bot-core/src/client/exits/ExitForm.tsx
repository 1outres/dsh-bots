import { useState } from "react"
import type { Translate } from "../types"
import {
  BlockRow,
  Button,
  ErrorText,
  Group,
  Row,
  TextArea,
  type TextDraft,
  TextInput,
  usePendingEdit,
} from "../ui"
import { messageOf } from "./model"

export interface ExitFormProps {
  readonly t: Translate
  readonly title: string
  readonly action: string
  readonly named: boolean
  submit(input: { readonly label: string; readonly config: string }): Promise<unknown>
  cancel?(): void
}

export function ExitForm({ t, title, action, named, submit, cancel }: ExitFormProps) {
  const [label, setLabel] = useState("")
  const [config, setConfig] = useState("")
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  usePendingEdit(label !== "" || config !== "")
  const draft: TextDraft = {
    text: config,
    error: null,
    editing: false,
    busy,
    change: setConfig,
    commit: () => {},
    reset: () => setConfig(""),
  }
  const send = async () => {
    setBusy(true)
    setFailure(null)
    try {
      await submit({ label, config })
      setLabel("")
      setConfig("")
      cancel?.()
    } catch (cause) {
      setFailure(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Group title={title}>
        {named && (
          <Row
            label={t("exits.form.name")}
            trailing={
              <TextInput
                value={label}
                label={t("exits.form.name")}
                maxLength={64}
                disabled={busy}
                onChange={setLabel}
                marks={{ "data-dshb-exit-name": "" }}
              />
            }
          />
        )}
        <BlockRow label={t("exits.form.config")} detail={t("exits.form.config.detail")}>
          <TextArea
            draft={draft}
            label={t("exits.form.config")}
            placeholder="[Interface]"
            rows={8}
            disabled={busy}
            marks={{ "data-dshb-exit-config": "" }}
          />
        </BlockRow>
      </Group>
      {failure !== null && <ErrorText>{failure}</ErrorText>}
      <div className="dshb-environment-actions">
        {cancel !== undefined && (
          <Button variant="secondary" disabled={busy} onClick={cancel}>
            {t("exits.form.cancel")}
          </Button>
        )}
        <Button
          variant="primary"
          disabled={busy || config.trim() === "" || (named && label.trim() === "")}
          onClick={() => void send()}
          marks={{ "data-dshb-exit-submit": "" }}
        >
          {action}
        </Button>
      </div>
    </>
  )
}
