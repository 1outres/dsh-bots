import type { ConnectorActionView, ConnectorDecision } from "../../shared/connectors"
import type { DecisionOutcome } from "../approvals/actions-model"
import { useDecision } from "../approvals/use-decision"
import { actionTone, deciderOf, decisionOf } from "../approvals/view"
import type { Translate } from "../types"
import { Button, StatusPill } from "../ui"

export interface ApprovalCardProps {
  readonly t: Translate
  readonly action: ConnectorActionView
  readonly itemId: string
  decide(actionId: string, decision: ConnectorDecision): Promise<DecisionOutcome>
}

function Decider({ t, action }: { readonly t: Translate; readonly action: ConnectorActionView }) {
  const decision = decisionOf(action.status)
  if (decision === undefined) return null
  const channel = deciderOf(decision)
  const text =
    channel === undefined
      ? t(`mainView.approval.by.web.${decision.decision}`)
      : t(channel.key, channel.params)
  return <p className="dshb-mv-approval-decider">{text}</p>
}

export function ApprovalCard(props: ApprovalCardProps) {
  const { t, action } = props
  const { status } = action
  const { busy, error, run } = useDecision(t, props.decide)
  const pending = status.state === "pending"
  return (
    <article
      className="dshb-mv-approval"
      data-state={status.state}
      data-dshb-main-view-item={props.itemId}
      data-dshb-action={action.id}
      aria-label={action.preview.title}
    >
      <div className="dshb-mv-approval-head">
        <span className="dshb-mv-approval-connector">
          {action.connector.name ?? action.connector.id}
        </span>
        <StatusPill tone={actionTone(status)} label={t(`approvals.state.${status.state}`)} />
      </div>
      <h3 className="dshb-mv-approval-title">{action.preview.title}</h3>
      {error !== undefined && (
        <p className="dshb-mv-approval-error" role="alert">
          {error}
        </p>
      )}
      {pending ? (
        <div className="dshb-mv-approval-buttons">
          <Button
            variant="secondary"
            disabled={busy !== undefined}
            marks={{ "data-dshb-action-decide": "reject" }}
            onClick={() => void run(action.id, "reject")}
          >
            {t(busy === "reject" ? "approvals.rejecting" : "approvals.reject")}
          </Button>
          <Button
            variant="primary"
            disabled={busy !== undefined}
            marks={{ "data-dshb-action-decide": "approve" }}
            onClick={() => void run(action.id, "approve")}
          >
            {t(busy === "approve" ? "approvals.approving" : "approvals.approve")}
          </Button>
        </div>
      ) : (
        <Decider t={t} action={action} />
      )}
    </article>
  )
}
