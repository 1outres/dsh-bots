import type { ConnectorIcon } from "@loutres/dsh-connectors/contract"
import type { ComponentType } from "react"
import { IconCalendar, IconConnectors, IconFolder, IconGlobe, IconMail, IconScreen } from "../icons"

export type PanelGlyph = ComponentType<{ size?: number }>

const BUILTIN_GLYPHS: Readonly<Record<string, PanelGlyph>> = {
  desktop: IconScreen,
  browser: IconGlobe,
  globe: IconGlobe,
  mail: IconMail,
  calendar: IconCalendar,
  files: IconFolder,
  folder: IconFolder,
}

function imageGlyph(url: string): PanelGlyph {
  return function ImageGlyph({ size = 16 }) {
    return <img className="dshb-cpanel-image" src={url} alt="" width={size} height={size} />
  }
}

export function panelGlyph(icon: ConnectorIcon): PanelGlyph {
  if (icon.kind === "image") return imageGlyph(icon.url)
  return BUILTIN_GLYPHS[icon.name] ?? IconConnectors
}
