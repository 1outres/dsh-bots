import type { BotExitsView, ExitView } from "../../shared/exits"
import type { FrameConfirmation } from "../settings-frame/flow"
import type { Translate } from "../types"
import { BlockRow, Button, Code, NoteRow, Row } from "../ui"
import type { ExitsClient } from "./client"

export interface KeyRowsProps {
  readonly t: Translate
  readonly exit: ExitView
  readonly exits: Pick<ExitsClient, "retryExitKey" | "cancelExitKey" | "forgetRetiredKey">
  confirm(request: FrameConfirmation): Promise<boolean>
  run(work: () => Promise<BotExitsView>): Promise<void>
}

export function KeyRows(props: KeyRowsProps) {
  return (
    <>
      <KeyChangeRow {...props} />
      <RetiredRows {...props} />
    </>
  )
}

function KeyChangeRow({ t, exit, exits, run }: KeyRowsProps) {
  const change = exit.keyChange
  if (change === null) return null
  if (change.state === "checking") {
    return (
      <NoteRow
        text={t("exits.key.checking", { relay: change.relay })}
        marks={{ "data-dshb-exit-key-checking": "" }}
      />
    )
  }
  return (
    <Row
      label={t("exits.key.failed")}
      detail={t("exits.key.failed.detail", { reason: change.reason, relay: change.relay })}
      detailTone="warning"
      marks={{ "data-dshb-exit-key-failed": "" }}
      trailing={
        <>
          <Button
            variant="secondary"
            disabled={exit.state.kind === "quarantined"}
            onClick={() => void run(() => exits.retryExitKey(exit.id))}
            marks={{ "data-dshb-exit-key-retry": "" }}
          >
            {t("exits.key.retry")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => void run(() => exits.cancelExitKey(exit.id))}
            marks={{ "data-dshb-exit-key-cancel": "" }}
          >
            {t("exits.key.cancel")}
          </Button>
        </>
      }
    />
  )
}

function RetiredRows({ t, exit, exits, confirm, run }: KeyRowsProps) {
  const removed = async (publicKey: string) => {
    const confirmed = await confirm({
      title: t("exits.retired.title"),
      description: t("exits.retired.description", { key: publicKey }),
      confirm: t("exits.retired.accept"),
      tone: "danger",
    })
    if (confirmed) await run(() => exits.forgetRetiredKey(exit.id, publicKey))
  }
  return exit.retired.map(({ publicKey }) => (
    <BlockRow
      key={publicKey}
      label={t("exits.retired")}
      detail={t("exits.retired.detail")}
      detailTone="warning"
      marks={{ "data-dshb-exit-retired": "" }}
      trailing={
        <Button variant="secondary" onClick={() => void removed(publicKey)}>
          {t("exits.retired.accept")}
        </Button>
      }
    >
      <Code>{publicKey}</Code>
    </BlockRow>
  ))
}
