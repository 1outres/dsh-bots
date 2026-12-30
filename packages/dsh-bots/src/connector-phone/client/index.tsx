import type { ConnectorPanelSlot } from "@loutres/dsh-bot-core"
import { lazy, Suspense } from "react"
import { PHONE_CONNECTOR_ID } from "../shared/connector"
import type { ClientContext } from "./dsh"
import { en, ja } from "./i18n"
import type { PhonePanelProps } from "./PhonePanel"

export const inject = ["slots", "locale"]

const NAMESPACE = "bot-connector-phone"
const SLOT: ConnectorPanelSlot = "bot-core.connector.panel"
const LazyPhonePanel = lazy(() =>
  import("./PhonePanel").then((module) => ({ default: module.PhonePanel })),
)

function PhonePanel(props: PhonePanelProps) {
  return (
    <Suspense fallback={null}>
      <LazyPhonePanel {...props} />
    </Suspense>
  )
}

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, { en, ja }), "phone: dictionaries")
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT, () =>
        ctx.slots.register({ name: SLOT, key: PHONE_CONNECTOR_ID, locale: NAMESPACE }, PhonePanel),
      ),
    "phone: panel body",
  )
}
