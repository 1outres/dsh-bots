import type { ConnectorText, PanelView } from "@loutres/dsh-connectors/contract"
import { type KeyboardEvent, type ReactNode, useMemo } from "react"
import type {
  ConnectorPanelFrame,
  ConnectorPanelProps,
  ConnectorPanelSlot,
} from "../../connector-panel-contract"
import type { BotView } from "../../shared/bots"
import type { PanelWidth } from "../files/panel-width"
import { useObservable } from "../hooks"
import { IconConnectors } from "../icons"
import { POPOVER_BODY_BOUNDS, PopoverPanelFrame } from "../shell/PopoverPanelFrame"
import { SidePanelFrame } from "../shell/SidePanelFrame"
import type { Translate } from "../types"
import { Button, EmptyState, ErrorText } from "../ui"
import type { OpenConnectorStream } from "./face"
import { panelGlyph } from "./icons"
import type { ConnectorPanelsFeed, ConnectorPanelsState } from "./model"

export const CONNECTOR_PANEL_SLOT: ConnectorPanelSlot = "bot-core.connector.panel"

export type RenderConnectorSlot = (
  key: ConnectorPanelSlot,
  owner: ConnectorPanelProps,
  options: { readonly entryKey: string; readonly fallback: ReactNode },
) => ReactNode

export type ConnectorPanelPlacement =
  | {
      readonly presentation: "side"
      readonly width: PanelWidth
      readonly containerRef: { readonly current: HTMLElement | null }
    }
  | {
      readonly presentation: "popover"
      readonly covered: boolean
      mount(popover: ReactNode): ReactNode
    }

const FRAMES: {
  readonly [Presentation in PanelView["presentation"]]: Extract<
    ConnectorPanelFrame,
    { readonly presentation: Presentation }
  >
} = {
  side: { presentation: "side" },
  popover: { presentation: "popover", bounds: POPOVER_BODY_BOUNDS },
}

export interface ConnectorPanelViewProps {
  readonly t: Translate
  readonly text: (value: ConnectorText) => string
  readonly bot: BotView
  readonly sessionId: string
  readonly connectorId: string
  readonly placement: ConnectorPanelPlacement
  readonly feed: ConnectorPanelsFeed
  readonly renderSlot: RenderConnectorSlot
  readonly openStream: OpenConnectorStream
  openSettings(): void
  close(): void
}

function panelOf(state: ConnectorPanelsState, connectorId: string): PanelView | undefined {
  return state.status === "ready"
    ? state.snapshot.panels.find((panel) => panel.connector === connectorId)
    : undefined
}

function titleOf(
  state: ConnectorPanelsState,
  panel: PanelView | undefined,
  connectorId: string,
  text: (value: ConnectorText) => string,
): string {
  if (panel !== undefined) return text(panel.title)
  const named =
    state.status === "ready"
      ? state.snapshot.connectors.find((connector) => connector.id === connectorId)
      : undefined
  return named === undefined ? connectorId : text(named.name)
}

function StatusNote(props: {
  readonly status: PanelView["status"]
  readonly text: (value: ConnectorText) => string
}) {
  const { status } = props
  if (status === undefined) return null
  const shown = props.text(status.text)
  return (
    <span
      className="dshb-cpanel-note"
      title={shown}
      data-tone={status.tone}
      data-dshb-cpanel-note=""
    >
      {shown}
    </span>
  )
}

export function ConnectorPanelView(props: ConnectorPanelViewProps) {
  const { t, text, connectorId, placement } = props
  const state = useObservable(props.feed)
  const panel = panelOf(state, connectorId)
  const title = titleOf(state, panel, connectorId, text)
  const held = panel?.status?.operatedBy === "person"
  const trailing = <StatusNote status={panel?.status} text={text} />
  const closeLabel = t("connectorPanel.close", { title })
  const marks = {
    "data-dshb-connector-panel": connectorId,
    "data-dshb-cpanel-presentation": placement.presentation,
  }
  const content = (
    <div className="dshb-cpanel-body">
      {state.status === "loading" && <p className="dshb-panel-note">{t("files.loading")}</p>}
      {state.status === "failed" && (
        <div className="dshb-panel-note">
          <ErrorText>{t("connectorPanel.feedFailed", { message: state.message })}</ErrorText>
        </div>
      )}
      {state.status === "ready" && panel === undefined && (
        <EmptyState
          icon={<IconConnectors size={28} />}
          title={t("connectorPanel.notReady", { title })}
          detail={t("connectorPanel.notReadyDetail")}
          action={
            <Button variant="secondary" onClick={props.openSettings}>
              {t("connectorPanel.openSettings")}
            </Button>
          }
          marks={{ "data-dshb-cpanel-state": "not-ready" }}
        />
      )}
      {panel !== undefined && <PanelBody {...props} panel={panel} title={title} />}
    </div>
  )
  switch (placement.presentation) {
    case "side":
      return (
        <SidePanelFrame
          label={title}
          title={title}
          trailing={trailing}
          closeLabel={closeLabel}
          resizeLabel={t("connectorPanel.resize", { title })}
          onClose={props.close}
          width={placement.width}
          containerRef={placement.containerRef}
          onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
            if (event.key !== "Escape" || event.defaultPrevented || held) return
            event.preventDefault()
            props.close()
          }}
          marks={marks}
        >
          {content}
        </SidePanelFrame>
      )
    case "popover":
      return placement.mount(
        <PopoverPanelFrame
          title={title}
          trailing={trailing}
          closeLabel={closeLabel}
          onClose={props.close}
          held={held}
          covered={placement.covered}
          returnFocusTo={() => [
            `[data-dshb-shell-entry="${CSS.escape(`connector:${connectorId}`)}"]`,
            "[data-dshb-shell-menu-button]",
          ]}
          marks={marks}
        >
          {content}
        </PopoverPanelFrame>,
      )
  }
}

function PanelBody(
  props: ConnectorPanelViewProps & { readonly panel: PanelView; readonly title: string },
) {
  const { t, panel, title, bot, sessionId, openStream, placement } = props
  const open = useMemo(
    () => (name: string) => openStream(bot.id, panel.entryId, name),
    [openStream, bot.id, panel.entryId],
  )
  const Glyph = panelGlyph(panel.icon)
  return (
    <>
      {props.renderSlot(
        CONNECTOR_PANEL_SLOT,
        {
          botId: bot.id,
          sessionId,
          connector: panel,
          frame: FRAMES[placement.presentation],
          openStream: open,
        },
        {
          entryKey: panel.connector,
          fallback: (
            <EmptyState
              icon={<Glyph size={28} />}
              title={t("connectorPanel.missing", { title })}
              marks={{ "data-dshb-cpanel-state": "missing" }}
            />
          ),
        },
      )}
    </>
  )
}
