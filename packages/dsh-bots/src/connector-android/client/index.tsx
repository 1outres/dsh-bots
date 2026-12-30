import type { ConnectorPanelSlot } from "@loutres/dsh-bot-core"
import { lazy, Suspense } from "react"
import type { ScreenPanelProps } from "../../android-device/entries/screen-panel"
import { SCREEN_EN, SCREEN_JA } from "../../android-device/entries/screen-text"
import { ANDROID_CONNECTOR_ID } from "../shared/connector"
import type { ClientContext } from "./dsh"

export const inject = ["slots", "locale"]

const NAMESPACE = "bot-connector-android"
const SLOT: ConnectorPanelSlot = "bot-core.connector.panel"
const LazyAndroidPanel = lazy(() =>
  import("./AndroidPanel").then((module) => ({ default: module.AndroidPanel })),
)

function AndroidPanel(props: ScreenPanelProps) {
  return (
    <Suspense fallback={null}>
      <LazyAndroidPanel {...props} />
    </Suspense>
  )
}

export function apply(ctx: ClientContext): void {
  ctx.effect(
    () => ctx.locale.register(NAMESPACE, { en: { ...SCREEN_EN }, ja: { ...SCREEN_JA } }),
    "android: dictionaries",
  )
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT, () =>
        ctx.slots.register(
          { name: SLOT, key: ANDROID_CONNECTOR_ID, locale: NAMESPACE },
          AndroidPanel,
        ),
      ),
    "android: panel body",
  )
}
