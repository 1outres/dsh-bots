import { describe, expect, it } from "vitest"
import { parseScreenDown } from "../../src/connector-desktop/shared/screen"

describe("screen items from the host", () => {
  it("reads the screen size", () => {
    expect(parseScreenDown({ type: "size", width: 1280, height: 1024 })).toEqual({
      type: "size",
      width: 1280,
      height: 1024,
    })
  })

  it("refuses a size that is not two positive pixels", () => {
    for (const value of [
      { type: "size", width: 0, height: 1024 },
      { type: "size", width: 1280, height: -1 },
      { type: "size", width: 1280.5, height: 1024 },
      { type: "size", width: 20000, height: 1024 },
    ]) {
      expect(() => parseScreenDown(value)).toThrow("unknown screen item")
    }
  })
})
