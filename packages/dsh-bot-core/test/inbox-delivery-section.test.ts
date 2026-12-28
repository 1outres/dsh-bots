import type { ConnectorHubUi } from "@loutres/dsh-connectors/client"
import { createElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { botOfSubject, DeliveryGroup } from "../src/client/inbox/TargetEventsSection"
import type { DeliveryLoad, DeliveryState } from "../src/client/inbox/use-delivery"
import { t } from "./support/client"

const fakeUi: Partial<ConnectorHubUi> = {
  Group: ({ title, children, marks }) =>
    createElement("section", { ...marks, "data-title": title }, children),
  Row: ({ label, detail, trailing }) =>
    createElement("div", { "data-row": "" }, label as ReactNode, detail, trailing as ReactNode),
  NoteRow: ({ text, tone }) => createElement("p", { "data-tone": tone }, text),
  Segmented: ({ value, choices, disabled }) =>
    createElement(
      "fieldset",
      { "data-value": value, disabled },
      choices.map((choice) => createElement("span", { key: choice.value }, choice.label)),
    ),
}

const ui = fakeUi as ConnectorHubUi

function render(load: DeliveryLoad, over: Partial<DeliveryState> = {}) {
  const delivery: DeliveryState = { load, busy: false, error: null, choose: vi.fn(), ...over }
  return renderToStaticMarkup(createElement(DeliveryGroup, { t, ui, entryId: "e1", delivery }))
}

describe("the event delivery section of a bot's connector", () => {
  it("shows nothing while it loads or when the connector has no events", () => {
    expect(render({ kind: "loading" })).toBe("")
    expect(render({ kind: "hidden" })).toBe("")
  })

  it("offers off, tell Main and keep, and explains the chosen one", () => {
    const html = render({ kind: "ready", delivery: "queue" })
    expect(html).toContain('data-dshb-inbox-delivery="e1"')
    expect(html).toContain('data-title="inbox.delivery.title"')
    expect(html).toContain("inbox.delivery.label")
    expect(html).toContain('data-value="queue"')
    expect(html).toContain("inbox.delivery.off")
    expect(html).toContain("inbox.delivery.notify")
    expect(html).toContain("inbox.delivery.queue")
    expect(html).toContain("inbox.delivery.queueDetail")
    expect(render({ kind: "ready", delivery: "notify" })).toContain("inbox.delivery.notifyDetail")
  })

  it("says why it cannot read or save the delivery", () => {
    expect(render({ kind: "failed", message: "gone" })).toMatch(
      /data-tone="danger">inbox.delivery.unreadable\(gone\)/,
    )
    const saving = render({ kind: "ready", delivery: "off" }, { busy: true, error: "refused" })
    expect(saving).toContain('disabled=""')
    expect(saving).toContain("inbox.delivery.saveFailed(refused)")
  })

  it("belongs to the bot pages only", () => {
    expect(botOfSubject({ kind: "target", target: { kind: "bot", id: "b1" } })).toBe("b1")
    expect(
      botOfSubject({ kind: "target", target: { kind: "workspace", id: "w1" } }),
    ).toBeUndefined()
    expect(botOfSubject({ kind: "global", targetKind: "bot" })).toBeUndefined()
  })
})
