import { useState } from "react"
import { foldText } from "../text-fold"
import type { Translate } from "../types"
import { Button } from "../ui"
import { type ApprovalArgument, ARGUMENT_FOLD } from "./approval-call"

function ArgumentValue({ t, text }: { readonly t: Translate; readonly text: string }) {
  const [whole, setWhole] = useState(false)
  const folded = foldText(text, ARGUMENT_FOLD)
  if (folded === undefined) return <dd>{text}</dd>
  return (
    <dd>
      <span className="dshb-approval-arg-text">{whole ? text : `${folded}…`}</span>
      <Button variant="row" expanded={whole} onClick={() => setWhole(!whole)}>
        {t(whole ? "approvals.body.fold" : "approvals.body.all")}
      </Button>
    </dd>
  )
}

export function ApprovalArguments(props: {
  readonly t: Translate
  readonly arguments: readonly ApprovalArgument[]
}) {
  const { t } = props
  return (
    <dl className="dshb-approval-args" aria-label={t("approvals.args")}>
      {props.arguments.map((argument) => (
        <div key={argument.key} className="dshb-approval-arg">
          <dt>{argument.key}</dt>
          <ArgumentValue t={t} text={argument.text} />
        </div>
      ))}
    </dl>
  )
}
