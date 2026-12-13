import type { BotInteraction } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { newDraft } from "../../src/matrix/host/cards/draft"
import { approvalOfKey } from "../../src/matrix/host/cards/keys"
import { renderCard } from "../../src/matrix/host/cards/render"
import { matrixText } from "../../src/matrix/host/format/markdown"

const TURN: BotInteraction = {
  id: "ap2",
  kind: "approval",
  subject: "workspace_session",
  question: { en: "Aria wants to use a session" },
  actions: ["allow-once", "allow-turn", "reject"],
  allowLabel: { en: "Allow once", ja: "今回だけ許可" },
  delegated: false,
}

describe("Matrix approval cards", () => {
  it("offers allowing the rest of the turn with its own reaction when the approval lists it", () => {
    const open = renderCard(TURN, newDraft([]), { kind: "open" }, "ja")
    expect(open.seeds).toEqual(["✅", "🔂", "❌"])
    expect(open.markdown).toContain("✅ 今回だけ許可 · 🔂 このターンは許可 · ❌ 拒否")
    expect(approvalOfKey("🔂")).toBe("allow-turn")
    const plain = renderCard(
      { ...TURN, actions: ["allow-once", "reject"] },
      newDraft([]),
      { kind: "open" },
      "en",
    )
    expect(plain.seeds).toEqual(["✅", "❌"])
    const closed = renderCard(
      TURN,
      newDraft([]),
      {
        kind: "closed",
        resolution: {
          kind: "answered",
          by: { via: "web" },
          answer: { kind: "approval", action: "allow-turn" },
        },
        self: "matrix",
      },
      "en",
    )
    expect(closed.markdown).toContain("- allow for this turn")
  })

  it("turns the backslash escapes of a detail into the characters they stand for", () => {
    const card = renderCard(
      {
        ...TURN,
        detail: {
          en: "- **Message**: ask\\_user\\_question \\*all\\* \\[x\\](y) \\<b\\> C:\\\\dir",
        },
      },
      newDraft([]),
      { kind: "open" },
      "en",
    )
    expect(matrixText(card.markdown).formatted_body).toContain(
      "<li><strong>Message</strong>: ask_user_question *all* [x](y) &lt;b&gt; C:\\dir</li>",
    )
  })
})
