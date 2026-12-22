import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, beforeAll, describe, expect, it, type MockInstance, vi } from "vitest"
import { en } from "../src/client/i18n"
import {
  EMPTY_DRAFT,
  type UploadProblem,
  withAttachments,
  withText,
} from "../src/client/main-input/draft"
import { MainComposer } from "../src/client/main-input/MainComposer"
import type { MainComposerModel } from "../src/client/main-input/model"
import {
  type ComposerState,
  connectionLost,
  INITIAL_COMPOSER,
  stateReceived,
} from "../src/client/main-input/state"
import { createStore } from "../src/client/observable"
import type { MainInputState } from "../src/shared/main-input"
import { translateWith } from "./support/client"

const t = translateWith(en)

const RUNNING: MainInputState = {
  botId: "a",
  mainSessionId: "m1",
  activity: "running",
  limits: { maxCount: 10, maxFileBytes: 100, maxMessageBytes: 200, chunkBytes: 4 },
}

const IDLE: MainInputState = { ...RUNNING, activity: "idle" }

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
const idle = stateReceived(INITIAL_COMPOSER, IDLE)

const sendButton = (html: string): string => {
  const action = html.indexOf('data-action="send"')
  return html.slice(html.lastIndexOf("<button", action), html.indexOf(">", action) + 1)
}

const failing = (problem: UploadProblem, retryable: boolean): ComposerState => ({
  ...idle,
  draft: withAttachments(EMPTY_DRAFT, [
    {
      key: "k",
      name: "big.zip",
      mediaType: "application/zip",
      bytes: 3000,
      status: { kind: "failed", problem, retryable },
    },
  ]),
})

const TOO_LARGE: UploadProblem = {
  kind: "host",
  failure: {
    code: "too-large",
    message: 'The file "big.zip" (3 KB) is larger than 1 KB.',
    values: { name: "big.zip", bytes: 3000, limit: 1000 },
  },
}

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

  it("keeps Send disabled while there is nothing to send", () => {
    expect(sendButton(render(idle))).toContain("disabled")
  })

  it("keeps Send pressable while a file uploads or has failed, so a press can explain", () => {
    const uploading = render({
      ...idle,
      draft: withAttachments(EMPTY_DRAFT, [
        {
          key: "k",
          name: "big.zip",
          mediaType: "application/zip",
          bytes: 3000,
          status: { kind: "uploading", sent: 1 },
        },
      ]),
    })
    expect(sendButton(uploading)).not.toContain("disabled")
    expect(sendButton(uploading)).toContain('data-readiness="uploading"')
    expect(sendButton(render(failing(TOO_LARGE, true)))).not.toContain("disabled")
    expect(sendButton(render(failing(TOO_LARGE, true)))).toContain('data-readiness="failed"')
  })
})

describe("Main composer failed attachments", () => {
  it("writes the reason on screen in the user's language, with a retry button", () => {
    const html = render(failing(TOO_LARGE, true))
    expect(html).toContain("big.zip is 2.9 KiB, over the 1000 B limit.")
    expect(html).not.toContain("larger than")
    expect(html).toContain("dshb-mc-retry")
  })

  it("says a lost connection in one short sentence", () => {
    const html = render(failing({ kind: "connection" }, true))
    expect(html).toContain("The connection failed. Try again.")
    expect(html).toContain("dshb-mc-retry")
  })

  it("says an unconfirmed upload in its own words, apart from a connection problem", () => {
    const html = render(failing({ kind: "unknown" }, true))
    expect(html).toContain("Could not confirm whether it was done. Try again.")
    expect(html).not.toContain("The connection failed. Try again.")
    expect(html).toContain("dshb-mc-retry")
  })

  it("offers no retry when it cannot help", () => {
    const html = render(failing(TOO_LARGE, false))
    expect(html).toContain("big.zip is 2.9 KiB, over the 1000 B limit.")
    expect(html).not.toContain("dshb-mc-retry")
  })
})

describe("Main composer while the connection is lost", () => {
  it("keeps the draft editable and only waits before sending", () => {
    const html = render(connectionLost(idle, "gone"))
    const textarea = /<textarea[^>]*>/.exec(html)?.[0] ?? ""
    const add = /<button[^>]*class="dshb-mc-add"[^>]*>/.exec(html)?.[0] ?? ""
    expect(textarea).not.toContain("disabled")
    expect(add).not.toContain("disabled")
    expect(html).not.toContain('data-locked=""')
    expect(sendButton(html)).toContain("disabled")
    expect(sendButton(html)).toContain('data-readiness="connecting"')
    expect(sendButton(html)).toContain('aria-label="Waiting for the connection"')
  })

  it("says that it is checking a send or a stop, and that it could not confirm a send", () => {
    const checking = render({
      ...idle,
      sendCheck: { kind: "confirming", requestId: "r" },
      stopCheck: "confirming",
    })
    expect(checking).toContain("Checking whether the message arrived…")
    expect(checking).toContain("Checking whether the turn stopped…")
    expect(render({ ...idle, sendCheck: { kind: "unconfirmed", requestId: "r" } })).toContain(
      "Could not confirm that it arrived. You can send it again without making a duplicate.",
    )
  })
})
