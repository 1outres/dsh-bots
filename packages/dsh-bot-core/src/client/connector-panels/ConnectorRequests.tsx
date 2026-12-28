import type { ConnectorText, PanelView } from "@loutres/dsh-connectors/contract"
import type { Translate } from "../types"
import { Button, Group, Row } from "../ui"
import { panelGlyph } from "./icons"
import type { ConnectorPanelsState } from "./model"
import type { ConnectorPanelPlaces } from "./places"

export interface OpenRequest {
  readonly connector: string
  readonly title: string
  readonly icon: PanelView["icon"]
  readonly presentation: PanelView["presentation"]
  readonly request: NonNullable<NonNullable<PanelView["status"]>["request"]>
}

export function requestsOf(
  state: ConnectorPanelsState,
  text: (value: ConnectorText) => string,
): readonly OpenRequest[] {
  if (state.status !== "ready") return []
  return state.snapshot.panels.flatMap((panel) => {
    const request = panel.status?.request
    return request === undefined
      ? []
      : [
          {
            connector: panel.connector,
            title: text(panel.title),
            icon: panel.icon,
            presentation: panel.presentation,
            request,
          },
        ]
  })
}

export function ConnectorRequests(props: {
  readonly t: Translate
  readonly sessionId: string
  readonly requests: readonly OpenRequest[]
  readonly places: ConnectorPanelPlaces
}) {
  const { t, sessionId, requests, places } = props
  if (requests.length === 0) return null
  return (
    <Group marks={{ "data-dshb-connector-requests": "" }}>
      {requests.map(({ connector, title, icon, presentation, request }) => {
        const Glyph = panelGlyph(icon)
        return (
          <Row
            key={request.id}
            leading={<Glyph size={16} />}
            label={request.reason}
            meta={title}
            description={request.reason}
            trailing={
              <Button
                variant="row"
                marks={{ "data-dshb-connector-request-open": connector }}
                onClick={() => places[presentation].open(sessionId, connector)}
              >
                {t("connectorRequest.open", { title })}
              </Button>
            }
          />
        )
      })}
    </Group>
  )
}
