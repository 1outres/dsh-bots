import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeAll, describe, expect, it, type MockInstance, vi } from "vitest"
import { EMPTY_DRAFT, withAttachments, withText } from "../src/client/main-input/draft"
import { MainComposer } from "../src/client/main-input/MainComposer"
import type { MainComposerModel } from "../src/client/main-input/model"
import { type ComposerState, INITIAL_COMPOSER, stateReceived } from "../src/client/main-input/state"
import { createStore } from "../src/client/observable"
import type { MainInputState } from "../src/shared/main-input"
import { t } from "./support/client"

const RUNNING: MainInputState = {
  botId: "a",
  mainSessionId: "m1",
  activity: "running",
  limits: { maxCount: 10, maxFileBytes: 100, maxMessageBytes: 200, chunkBytes: 4 },
}

let errors: MockInstance<typeof console.error>

beforeAll(() => {
  const original = console.error.bind(console)
  errors = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    if (String(args[0]).includes("useLayoutEffect does nothing on the server")) return
    original(...args)
  })
})

afterAll(() => errors.mockRestore())

function render(composer: ComposerState): string {
  const store = createStore(composer)
  const model = {
    botId: "a",
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
  } as unknown as MainComposerModel
  return renderToStaticMarkup(
    createElement(MainComposer, {
      t,
      sessionId: "m1",
      variant: "composer",
      composerOf: () => model,
    }),
  )
}

const running = stateReceived(INITIAL_COMPOSER, RUNNING)

describe("Main composer buttons", () => {
  it("shows Stop beside Send while a draft is written during a run", () => {
    const html = render({ ...running, draft: withText(EMPTY_DRAFT, "next") })
    expect(html).toContain('class="dshb-mc-stop"')
    expect(html).toContain('data-action="send"')
    expect(html.indexOf("dshb-mc-stop")).toBeLessThan(html.indexOf('data-action="send"'))
  })

  it("shows Stop as the one primary button when the draft is empty", () => {
    const html = render(running)
    expect(html).not.toContain("dshb-mc-stop")
    expect(html).toContain('class="dshb-mc-primary"')
    expect(html).toContain('data-action="stop"')
  })
})

describe("Main composer failed attachments", () => {
  const failed = (retryable: boolean) =>
    render({
      ...stateReceived(INITIAL_COMPOSER, { ...RUNNING, activity: "idle" }),
      draft: withAttachments(EMPTY_DRAFT, [
        {
          key: "k",
          name: "big.zip",
          mediaType: "application/zip",
          bytes: 3000,
          status: { kind: "failed", message: "It is too large.", retryable },
        },
      ]),
    })

  it("writes the reason on screen, with a retry button when trying again can help", () => {
    const html = failed(true)
    expect(html).toContain("It is too large.")
    expect(html).toContain("dshb-mc-retry")
  })

  it("offers no retry when it cannot help", () => {
    const html = failed(false)
    expect(html).toContain("It is too large.")
    expect(html).not.toContain("dshb-mc-retry")
  })
})
