import type { ConnectorText, PanelView } from "@loutres/dsh-connectors/contract"
import { constant } from "../observable"
import type { ShellMenuEntry } from "../shell-menu"
import { panelGlyph } from "./icons"
import type { ConnectorPanelPlaces } from "./places"

const FIRST_ORDER = 200

export function connectorEntries(
  panels: readonly PanelView[],
  places: ConnectorPanelPlaces,
  text: (value: ConnectorText) => string,
): ShellMenuEntry[] {
  return panels.map((panel, index) => {
    const place = places[panel.presentation]
    const waiting = constant(panel.status?.request !== undefined)
    return {
      id: `connector:${panel.connector}`,
      order: FIRST_ORDER + index,
      label: (t, bot) => t("shell.connector", { title: text(panel.title), name: bot.name }),
      title: () => text(panel.title),
      icon: panelGlyph(panel.icon),
      pressed: ({ sessionId }) => place.shows(sessionId, panel.connector),
      attention: () => waiting,
      run: ({ sessionId }) => place.toggle(sessionId, panel.connector),
    }
  })
}
