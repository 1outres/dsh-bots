import { MIN_WIDTH, type WidthBounds, widthBounds } from "../files/panel-width"

export const CHAT_MIN_WIDTH = 640

export const MENU_BAR_WIDTH = 52

export interface PanelLayoutInput {
  readonly shellWidth: number | undefined
  readonly panelWidth: number
  readonly compact: boolean
}

export type PanelPlacement =
  | { readonly layout: "sheet" }
  | {
      readonly layout: "beside"
      readonly width: number
      readonly bounds: WidthBounds | undefined
    }

export function panelPlacement({
  shellWidth,
  panelWidth,
  compact,
}: PanelLayoutInput): PanelPlacement {
  if (compact) return { layout: "sheet" }
  if (shellWidth === undefined) return { layout: "beside", width: panelWidth, bounds: undefined }
  const room = shellWidth - MENU_BAR_WIDTH - CHAT_MIN_WIDTH
  if (room < MIN_WIDTH) return { layout: "sheet" }
  const bounds = { min: MIN_WIDTH, max: Math.min(widthBounds(shellWidth).max, room) }
  return {
    layout: "beside",
    width: Math.min(Math.max(panelWidth, bounds.min), bounds.max),
    bounds,
  }
}
