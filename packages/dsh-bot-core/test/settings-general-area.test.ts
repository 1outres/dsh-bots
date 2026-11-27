import { describe, expect, it } from "vitest"
import { createGeneralArea } from "../src/host/settings/areas/general"
import type { BotAvatar } from "../src/shared/avatar"
import type { BotDeliveryMode, BotUpdateInput, BotView } from "../src/shared/bots"

const botWith = (avatar: BotAvatar, busyDelivery: BotDeliveryMode = "steer"): BotView => ({
  id: "a",
  name: "Ada",
  avatar,
  mainSessionId: "m",
  mainStartedAt: 1,
  sessionIds: [],
  formerMainIds: [],
  toolExecution: "native",
  timezone: "UTC",
  busyDelivery,
  createdAt: 1,
})

const CAPSULE: BotAvatar = { kind: "character", character: "capsule", color: "#6366F1" }

const entriesOf = async (bot: BotView) => {
  const area = createGeneralArea({ bot: () => bot, update: async () => bot })
  return area.entries("a", new AbortController().signal)
}

const avatarEntry = async (avatar: BotAvatar) =>
  (await entriesOf(botWith(avatar))).find((entry) => entry.key === "avatar")?.value

describe("general settings area", () => {
  it("names the bot's robot character, initial or image", async () => {
    expect(await avatarEntry({ kind: "character", character: "kitty", color: "#6366F1" })).toEqual({
      raw: "character",
      shown: { en: "Cat ears (robot character)", ja: "ネコミミ（ロボットのキャラクター）" },
    })
    expect(await avatarEntry({ kind: "initial", text: "A", color: "#6366F1" })).toEqual({
      raw: "initial",
      shown: { en: "A (initials)", ja: "A（文字）" },
    })
    expect(await avatarEntry({ kind: "image", dataUrl: "data:image/png;base64,AA" })).toEqual({
      raw: "image",
      shown: { en: "An image", ja: "画像" },
    })
  })

  it("offers the busy delivery as a choice of steer or queue that needs the owner's approval", async () => {
    const entry = (await entriesOf(botWith(CAPSULE, "steer"))).find(
      (found) => found.key === "busyDelivery",
    )
    expect(entry).toMatchObject({
      key: "busyDelivery",
      label: { en: "Messages while busy", ja: "実行中に届いたメッセージ" },
      value: { raw: "steer", shown: { en: "Read in the current turn", ja: "今のターンで読む" } },
      accepts: {
        kind: "choice",
        choices: [
          { value: "steer", label: { en: "Read in the current turn", ja: "今のターンで読む" } },
          {
            value: "queue",
            label: { en: "Read after the current turn", ja: "今のターンの後で読む" },
          },
        ],
      },
      change: "approve",
    })
    expect(entry?.agentNote).toMatch(/steer/)
    expect(entry?.agentNote).toMatch(/queue/)
    const queued = (await entriesOf(botWith(CAPSULE, "queue"))).find(
      (found) => found.key === "busyDelivery",
    )
    expect(queued?.value).toEqual({
      raw: "queue",
      shown: { en: "Read after the current turn", ja: "今のターンの後で読む" },
    })
  })

  it("applies a busy delivery change through the bot update", async () => {
    const updates: BotUpdateInput[] = []
    const area = createGeneralArea({
      bot: () => botWith(CAPSULE),
      update: async (_botId, input) => {
        updates.push(input)
        return botWith(CAPSULE, "queue")
      },
    })
    await expect(area.apply("a", [{ key: "busyDelivery", value: "queue" }])).resolves.toEqual({
      applied: true,
    })
    expect(updates).toEqual([{ busyDelivery: "queue" }])
  })
})
