import type { CSSProperties } from "react"
import { ScreenPanel, type ScreenPanelProps } from "../../android-device/entries/screen-panel"
import { PANEL_CSS } from "./styles"

export type AndroidPanelProps = Omit<ScreenPanelProps, "reaches">

export function AndroidPanel(props: AndroidPanelProps) {
  const { frame } = props
  const style =
    frame.presentation === "side"
      ? undefined
      : ({
          "--dsan-max-width": frame.bounds.width,
          "--dsan-max-height": frame.bounds.height,
        } as CSSProperties)
  return (
    <div className="dsan-panel" style={style}>
      <style>{PANEL_CSS}</style>
      <ScreenPanel {...props} reaches="vm" />
    </div>
  )
}
