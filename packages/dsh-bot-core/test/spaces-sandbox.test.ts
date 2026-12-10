import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import { SpaceFrameView } from "../src/client/spaces/SpacePanel"
import { contentPolicy } from "../src/host/spaces/headers"
import { WRAPPER_TEXTS } from "../src/host/spaces/texts"
import { wrapperHtml } from "../src/host/spaces/wrapper"
import { SPACE_SANDBOX, SPACE_SANDBOX_TOKENS } from "../src/shared/spaces"
import { t } from "./support/client"
import { spaceView } from "./support/spaces-client"

const TOKEN = "A".repeat(43)

describe("Space sandbox", () => {
  it("is one shared token list", () => {
    expect(SPACE_SANDBOX_TOKENS).toEqual([
      "allow-scripts",
      "allow-forms",
      "allow-popups",
      "allow-popups-to-escape-sandbox",
      "allow-modals",
      "allow-downloads",
    ])
    expect(SPACE_SANDBOX).toBe(SPACE_SANDBOX_TOKENS.join(" "))
  })

  it("is the same value in the CSP, the wrapper and the panel", () => {
    expect(contentPolicy("dsh.example", TOKEN)).toContain(`sandbox ${SPACE_SANDBOX};`)
    const html = wrapperHtml({
      token: TOKEN,
      botName: "Mia",
      title: "Plan",
      avatarDataUrl: "data:image/png;base64,AA",
      texts: WRAPPER_TEXTS.en,
    })
    expect(html).toContain(`sandbox="${SPACE_SANDBOX}"`)
    const space = spaceView("a", "demo")
    const panel = renderToStaticMarkup(
      createElement(SpaceFrameView, {
        t,
        space,
        state: { status: "ready", url: "/bot-spaces/s/TOKEN/", load: 1 },
        onRetry() {},
      }),
    )
    expect(panel).toContain(`sandbox="${SPACE_SANDBOX}"`)
  })
})
