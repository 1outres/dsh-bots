import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { MIN_WIDTH } from "../src/client/files/panel-width"
import { CHAT_MIN_WIDTH, MENU_BAR_WIDTH, panelPlacement } from "../src/client/shell/panel-layout"
import { ShellMenuButton } from "../src/client/shell/ShellMenuBar"
import { Banner } from "../src/client/shell/ShellNotice"
import { createSidePanels } from "../src/client/shell/side-panels"
import { builtinShellEntries } from "../src/client/shell-menu"
import { SHELL_CSS } from "../src/client/styles-shell"
import { EmptyState, NavRow } from "../src/client/ui"
import { createViewer } from "../src/client/viewer"
import { idleApprovals, idleConnectorPanels, idleInquiries, t, value } from "./support/client"

describe("side panel placement", () => {
  const roomy = CHAT_MIN_WIDTH + MENU_BAR_WIDTH + 640

  it("sits beside the chat, at the width it was given while the chat keeps 640px", () => {
    expect(panelPlacement({ shellWidth: roomy, panelWidth: 640, compact: false })).toMatchObject({
      layout: "beside",
      width: 640,
    })
  })

  it("gives way before the chat does, down to the narrowest panel", () => {
    expect(panelPlacement({ shellWidth: 1150, panelWidth: 640, compact: false })).toEqual({
      layout: "beside",
      width: 458,
      bounds: { min: MIN_WIDTH, max: 458 },
    })
    expect(
      panelPlacement({
        shellWidth: CHAT_MIN_WIDTH + MENU_BAR_WIDTH + MIN_WIDTH,
        panelWidth: 640,
        compact: false,
      }),
    ).toMatchObject({ layout: "beside", width: MIN_WIDTH })
  })

  it("never lets a panel cover the chat: a sheet once the narrowest panel does not fit", () => {
    const tight = CHAT_MIN_WIDTH + MENU_BAR_WIDTH + MIN_WIDTH - 1
    expect(panelPlacement({ shellWidth: tight, panelWidth: 420, compact: false })).toEqual({
      layout: "sheet",
    })
  })

  it("is a sheet on a compact window, and beside the chat until the shell is measured", () => {
    expect(panelPlacement({ shellWidth: roomy, panelWidth: 420, compact: true })).toEqual({
      layout: "sheet",
    })
    expect(panelPlacement({ shellWidth: undefined, panelWidth: 420, compact: false })).toEqual({
      layout: "beside",
      width: 420,
      bounds: undefined,
    })
  })
})

describe("shell styles", () => {
  it("make the header, panel and notice buttons at least 44px on touch", () => {
    const touch = SHELL_CSS.slice(SHELL_CSS.indexOf("@media (pointer: coarse)"))
    expect(touch).toMatch(/\.dshb-shell-header \.dshb-shell-button[^}]*width: 44px; height: 44px/)
    expect(touch).toContain(".dshb-shell-menu-item { min-height: 44px; }")
  })

  it("keeps the menu bar a narrow column of 32px icon buttons", () => {
    expect(MENU_BAR_WIDTH).toBe(52)
    expect(SHELL_CSS).toMatch(/\.dshb-shell-bar \{[^}]*width: 52px/)
  })

  it("clears the window controls in the header only, not in the conversation under it", () => {
    expect(SHELL_CSS).toMatch(
      /\.dshb-shell-header \{[^}]*padding-inline-start: max\(20px, var\(--dsh-frame-leading-clearance, 0px\)\)/,
    )
    expect(SHELL_CSS).toMatch(
      /\.dshb-shell :where\(\[data-conversation-scroll\]\) \{ --dsh-frame-leading-clearance: initial; \}/,
    )
    expect(SHELL_CSS).toMatch(
      /\.dshb-shell-bar \.dshb-shell-button \{ width: 32px; height: 32px; \}/,
    )
    expect(SHELL_CSS).not.toContain(".dshb-shell-caption")
  })

  it("puts the notices in the flow instead of over the transcript", () => {
    expect(SHELL_CSS).not.toMatch(/\.dshb-shell-banners \{[^}]*position: absolute/)
  })
})

describe("shell banners", () => {
  it("say one line in a tone, dismissible with an icon button", () => {
    const html = renderToStaticMarkup(
      createElement(Banner, {
        t,
        tone: "warning",
        role: "alert",
        marker: "data-dshb-shell-test",
        text: "Locked",
        dismiss: { onDismiss: () => {}, afterDismiss: () => {} },
      }),
    )
    expect(html).toContain(
      'class="dshb-shell-banner" data-tone="warning" role="alert" data-dshb-shell-test=""',
    )
    expect(html).toContain('aria-label="error.dismiss"')
    expect(html).not.toContain("dshb-link")
  })
})

describe("folded menu bar", () => {
  it("is a closed menu button until pressed", () => {
    const viewer = createViewer()
    const menu = value(
      builtinShellEntries({
        viewer,
        panels: createSidePanels(viewer),
        approvals: idleApprovals,
        inquiries: idleInquiries,
        connectorPanels: idleConnectorPanels.panels,
      }),
    )
    const html = renderToStaticMarkup(
      createElement(ShellMenuButton, { t, menu, renderEntry: () => null }),
    )
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('data-dshb-shell-menu-button=""')
    expect(html).not.toContain('role="menu"')
  })
})

describe("ui additions", () => {
  it("a disclosing NavRow says whether it is expanded", () => {
    const html = renderToStaticMarkup(
      createElement(NavRow, { label: "Sent", expanded: true, onOpen: () => {} }),
    )
    expect(html).toContain("data-expanded")
    expect(html).toContain('aria-expanded="true"')
    const plain = renderToStaticMarkup(createElement(NavRow, { label: "Open", onOpen: () => {} }))
    expect(plain).not.toContain("expanded")
  })

  it("an EmptyState shows one detail line under its title", () => {
    const html = renderToStaticMarkup(
      createElement(EmptyState, { icon: null, title: "Waiting", detail: "the VM is stopped" }),
    )
    expect(html).toContain('<div class="dshb-ui-empty-detail">the VM is stopped</div>')
  })
})
