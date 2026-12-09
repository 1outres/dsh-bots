import { describe, expect, it } from "vitest"
import { awaitingReply, endedReply } from "../src/host/connectors/texts"
import { CONNECTOR_TOOL_OUTPUT } from "../src/plugins/connectors"
import type { ConnectorAction } from "../src/shared/connectors"

const metaOf = (value: unknown) =>
  CONNECTOR_TOOL_OUTPUT.presentationMeta?.(undefined, value as never)

const ACTION: ConnectorAction = {
  id: "action-1",
  botId: "bot",
  connectorId: "mail",
  tool: "send",
  args: { to: "alice" },
  preview: { title: "Send the mail", fields: [] },
  sessionId: "s",
  createdAt: 10,
  expiresAt: 20,
  status: { state: "pending" },
}

describe("a connector tool's result", () => {
  it("names the action a result waits for", () => {
    expect(metaOf({ text: "waiting", actionId: "action-1" })).toEqual({ actionId: "action-1" })
  })

  it("presents nothing for a result that waits for nothing", () => {
    expect(metaOf({ text: "done" })).toEqual({})
    expect(metaOf({ text: "0", actionId: 3 })).toEqual({})
  })

  it("renders the text and the images of the call", () => {
    const blocks = CONNECTOR_TOOL_OUTPUT.render(undefined, {
      text: "done",
      images: [{ attachmentId: "i1", mediaType: "image/png", bytes: 1, width: 1, height: 1 }],
    } as never)
    expect(blocks[0]).toEqual({ type: "text", text: "done" })
    expect(blocks[1]).toMatchObject({ type: "image", attachment: { attachmentId: "i1" } })
  })
})

describe("the replies of a connector tool", () => {
  it("carries the action a call waits for", () => {
    expect(awaitingReply(ACTION, "main").actionId).toBe("action-1")
  })

  it("carries no action once the call is decided", () => {
    const decided: ConnectorAction = {
      ...ACTION,
      status: {
        state: "rejected",
        decision: { decision: "reject", origin: { kind: "web" }, at: 30 },
      },
    }
    expect(endedReply(decided, "main").actionId).toBeUndefined()
  })
})
