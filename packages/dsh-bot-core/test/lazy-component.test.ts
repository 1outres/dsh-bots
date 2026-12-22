import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { lazyOn } from "../src/client/lazy"
import type { Observable } from "../src/client/types"
import { value } from "./support/client"

describe("a component that loads only when it is shown", () => {
  it("does not import its code while it is hidden, and imports it once it is shown", () => {
    const shown = value(false)
    const load = vi.fn(
      async () =>
        function Target() {
          return createElement("p", null, "loaded")
        },
    )
    const Component = lazyOn(
      load,
      (props: { readonly shown: Observable<boolean> }) => props.shown,
      (open) => open,
    )
    expect(renderToStaticMarkup(createElement(Component, { shown }))).toBe("")
    expect(load).not.toHaveBeenCalled()
    shown.set(true)
    renderToStaticMarkup(createElement(Component, { shown }))
    expect(load).toHaveBeenCalledOnce()
  })
})
