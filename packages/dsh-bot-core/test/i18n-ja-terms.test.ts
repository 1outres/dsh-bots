import { describe, expect, it } from "vitest"
import { ja } from "../src/client/i18n"
import { DELIVERY_LABEL } from "../src/host/settings/areas/connector-entries"

describe("the Japanese terms of bot-core", () => {
  it("always writes Main セッション", () => {
    const texts = [...Object.values(ja), ...Object.values(DELIVERY_LABEL).map((text) => text.ja)]
    expect(texts.filter((text) => text?.includes("メインセッション"))).toEqual([])
    expect(ja["inbox.delivery.notifyDetail"]).toContain("Main セッション")
    expect(DELIVERY_LABEL.notify.ja).toBe("Main セッションに伝える")
  })
})
