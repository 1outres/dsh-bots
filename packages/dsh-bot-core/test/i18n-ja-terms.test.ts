import { describe, expect, it } from "vitest"
import { ja } from "../src/client/i18n"
import { DELIVERY_LABEL } from "../src/host/settings/areas/connectors"

describe("the Japanese terms of bot-core", () => {
  it("says the same word for a ready provider and a ready connector", () => {
    expect(ja["connections.readiness.ready"]).toBe(ja["connectors.state.ready"])
    expect(ja["connections.readiness.ready"]).toBe("使用できます")
  })

  it("always writes Main セッション", () => {
    const texts = [...Object.values(ja), ...Object.values(DELIVERY_LABEL).map((text) => text.ja)]
    expect(texts.filter((text) => text?.includes("メインセッション"))).toEqual([])
    expect(ja["connectors.events.notify"]).toBe("Main セッションに伝える")
  })
})
