import type { EntrySectionProps } from "@loutres/dsh-connectors/client"
import { CONNECTOR_EVENT_DELIVERIES, type ConnectorEventDelivery } from "../../shared/inbox"
import type { MessageKey } from "../i18n"
import type { Translate } from "../types"
import type { InboxClient } from "./client"
import { type DeliveryState, useDelivery } from "./use-delivery"

export interface InboxEventsFace {
  readonly inbox: InboxClient
}

type Props = EntrySectionProps & InboxEventsFace & { readonly t: Translate }

const CHOICE: Readonly<Record<ConnectorEventDelivery, MessageKey>> = {
  off: "inbox.delivery.off",
  notify: "inbox.delivery.notify",
  queue: "inbox.delivery.queue",
}

const DETAIL: Readonly<Record<ConnectorEventDelivery, MessageKey>> = {
  off: "inbox.delivery.offDetail",
  notify: "inbox.delivery.notifyDetail",
  queue: "inbox.delivery.queueDetail",
}

export function botOfSubject(subject: EntrySectionProps["subject"]): string | undefined {
  return subject.kind === "target" && subject.target.kind === "bot" ? subject.target.id : undefined
}

export function InboxEventsSection(props: Props) {
  const { t, ui, subject, entry, inbox } = props
  const botId = botOfSubject(subject)
  const delivery = useDelivery(inbox, botId, entry.connector === undefined ? undefined : entry.id)
  return <DeliveryGroup t={t} ui={ui} entryId={entry.id} delivery={delivery} />
}

export interface DeliveryGroupProps {
  readonly t: Translate
  readonly ui: EntrySectionProps["ui"]
  readonly entryId: string
  readonly delivery: DeliveryState
}

export function DeliveryGroup({ t, ui, entryId, delivery }: DeliveryGroupProps) {
  const title = t("inbox.delivery.title")
  const marks = { "data-dshb-inbox-delivery": entryId }
  switch (delivery.load.kind) {
    case "loading":
    case "hidden":
      return null
    case "failed":
      return (
        <ui.Group title={title} marks={marks}>
          <ui.NoteRow
            text={t("inbox.delivery.unreadable", { message: delivery.load.message })}
            tone="danger"
          />
        </ui.Group>
      )
    case "ready": {
      const current = delivery.load.delivery
      const label = t("inbox.delivery.label")
      return (
        <ui.Group title={title} marks={marks}>
          <ui.Row
            label={label}
            detail={t(DETAIL[current])}
            trailing={
              <ui.Segmented
                label={label}
                value={current}
                disabled={delivery.busy}
                choices={CONNECTOR_EVENT_DELIVERIES.map((value) => ({
                  value,
                  label: t(CHOICE[value]),
                }))}
                onChange={(value) => void delivery.choose(value)}
                marks={{ "data-dshb-inbox-delivery-choice": "" }}
              />
            }
          />
          {delivery.error !== null && (
            <ui.NoteRow
              text={t("inbox.delivery.saveFailed", { message: delivery.error })}
              tone="danger"
            />
          )}
        </ui.Group>
      )
    }
  }
}
