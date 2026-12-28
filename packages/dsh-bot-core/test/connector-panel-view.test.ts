import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import {
  type ConnectorPanelPlacement,
  ConnectorPanelView,
  type RenderConnectorSlot,
} from "../src/client/connector-panels/ConnectorPanel"
import type { ConnectorPanelsState } from "../src/client/connector-panels/model"
import { bot, t } from "./support/client"
import { desktopPanel, readyPanels } from "./support/panels"

const OPERATED = readyPanels([
  desktopPanel({
    status: { text: { en: "A person is operating" }, tone: "busy", operatedBy: "person" },
  }),
])

const NOT_READY = readyPanels([], [{ id: "desktop", name: { en: "Desktop connector" } }])

const SIDE: ConnectorPanelPlacement = {
  presentation: "side",
  width: { getSnapshot: () => 720, subscribe: () => () => {}, resize: () => {} },
  containerRef: { current: null },
}

function render(
  state: ConnectorPanelsState,
  renderSlot: RenderConnectorSlot = () => null,
  placement: ConnectorPanelPlacement = SIDE,
  openStream = vi.fn(),
) {
  return renderToStaticMarkup(
    createElement(ConnectorPanelView, {
      t,
      text: (value) => value.en,
      bot: bot("x", "m1"),
      sessionId: "m1",
      connectorId: "desktop",
      feed: { getSnapshot: () => state, subscribe: () => () => {} },
      placement,
      renderSlot,
      openStream,
      openSettings: () => {},
      close: () => {},
    }),
  )
}

describe("ConnectorPanelView", () => {
  it("frames the panel with its title and the connector's status, toned", () => {
    const html = render(OPERATED)
    expect(html).toContain("Desktop")
    expect(html).toMatch(/data-tone="busy" data-dshb-cpanel-note="">A person is operating/)
  })

  it("says when the connector is not ready for the bot, naming it, with a way to its settings", () => {
    const html = render(NOT_READY)
    expect(html).toContain('data-dshb-cpanel-state="not-ready"')
    expect(html).toContain("connectorPanel.notReady(Desktop connector)")
    expect(html).toContain("connectorPanel.notReadyDetail")
    expect(html).toContain("connectorPanel.openSettings")
    expect(render({ status: "loading" })).toContain("files.loading")
    expect(render({ status: "failed", message: "gone" })).toContain(
      "connectorPanel.feedFailed(gone)",
    )
  })

  it("renders the connector's body from the platform's panel, keyed by its connector, opening streams of its entry", () => {
    const openStream = vi.fn()
    const renderSlot = vi.fn<RenderConnectorSlot>((_key, owner, options) =>
      createElement("div", { "data-body": owner.connector.connector }, options.fallback),
    )
    const html = render(OPERATED, renderSlot, SIDE, openStream)
    expect(renderSlot).toHaveBeenCalledWith(
      "bot-core.connector.panel",
      expect.objectContaining({ botId: "x", sessionId: "m1" }),
      expect.objectContaining({ entryKey: "desktop" }),
    )
    expect(html).toContain('data-body="desktop"')
    expect(html).toContain("connectorPanel.missing(Desktop)")
    const owner = renderSlot.mock.calls[0]?.[1]
    expect(owner?.frame).toEqual({ presentation: "side" })
    expect(owner?.connector.entryId).toBe("entry-desktop")
    owner?.openStream("screen")
    expect(openStream).toHaveBeenCalledWith("x", "entry-desktop", "screen")
  })

  it("draws a popover over the app, whose body gets the popover's bounds", () => {
    const mounted: ReactNode[] = []
    const popover = (covered: boolean): ConnectorPanelPlacement => ({
      presentation: "popover",
      covered,
      mount: (node) => {
        mounted.push(node)
        return node
      },
    })
    const html = render(NOT_READY, () => null, popover(false))
    expect(mounted).toHaveLength(1)
    expect(html).toContain('class="dshb-overlay-mask"')
    expect(html).toContain('class="dshb-overlay dshb-popover"')
    expect(html).toContain('role="dialog" aria-modal="true"')
    expect(html).toContain('data-dshb-cpanel-presentation="popover"')
    expect(html).not.toContain("connectorPanel.resize")
    expect(html).not.toContain("data-covered")
    expect(render(NOT_READY, () => null, popover(true))).toContain("data-covered")
    const renderSlot = vi.fn<RenderConnectorSlot>(() => null)
    render(OPERATED, renderSlot, popover(false))
    expect(renderSlot.mock.calls[0]?.[1].frame).toEqual({
      presentation: "popover",
      bounds: {
        width: "var(--dshb-overlay-body-width)",
        height: "var(--dshb-overlay-body-height)",
      },
    })
  })
})
