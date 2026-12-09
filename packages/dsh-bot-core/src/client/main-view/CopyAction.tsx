import { IconCheck, IconCopy } from "../icons"
import type { Translate } from "../types"
import { clipboardWritable } from "../ui/CopyButton"
import { useCopied } from "./use-copied"

export function CopyAction({ t, text }: { readonly t: Translate; readonly text: string }) {
  const { copied, copy } = useCopied()
  if (!clipboardWritable()) return null
  const label = t(copied ? "mainView.copied" : "mainView.copy")
  return (
    <>
      <button
        type="button"
        className="dshb-mv-action"
        aria-label={label}
        title={label}
        data-copied={copied ? "" : undefined}
        onClick={() => copy(text)}
      >
        {copied ? <IconCheck size={15} /> : <IconCopy size={15} />}
      </button>
      <span className="dshb-visually-hidden" role="status">
        {copied ? label : ""}
      </span>
    </>
  )
}

export function MessageActions(props: {
  readonly t: Translate
  readonly text: string
  readonly side: "start" | "end"
}) {
  if (!clipboardWritable() || props.text === "") return null
  return (
    <div className="dshb-mv-actions" data-side={props.side}>
      <CopyAction t={props.t} text={props.text} />
    </div>
  )
}
