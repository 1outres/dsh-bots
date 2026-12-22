import { describe, expect, it } from "vitest"
import { composerTextMaxHeight } from "../src/client/main-input/viewport"

describe("the composer's height on a small viewport", () => {
  it("stops at 40% of the height the user can see", () => {
    expect(composerTextMaxHeight(360)).toBe(144)
    expect(composerTextMaxHeight(900)).toBe(360)
    expect(composerTextMaxHeight(0)).toBe(0)
  })
})
