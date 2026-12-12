import { describe, expect, it } from "vitest"
import { resolveContentWidth } from "../src/client/ShellWidthControls"

describe("resolveContentWidth", () => {
  it("keeps DSH's adaptive ceiling and the saved preference inside the column", () => {
    expect(resolveContentWidth(2000, null)).toBe(880)
    expect(resolveContentWidth(900, null)).toBe(680)
    expect(resolveContentWidth(2000, 1000)).toBe(1000)
    expect(resolveContentWidth(2000, 200)).toBe(640)
    expect(resolveContentWidth(700, 900)).toBe(640)
  })
})
