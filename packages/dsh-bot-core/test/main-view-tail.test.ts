import { describe, expect, it } from "vitest"
import {
  followedTail,
  INITIAL_TAIL,
  isOwnMessage,
  itemsAfter,
  nearTail,
  type SettleOptions,
  scrolledTo,
  itemsSettled as settled,
  type TailState,
  tailEntries,
  unreadStart,
  unseenCount as unseen,
} from "../src/client/main-view/tail"
import type { MainPendingMessage, MainTimelineItem } from "../src/shared/main-view"

const itemsSettled = (
  tail: TailState,
  items: readonly MainTimelineItem[],
  options?: SettleOptions,
) => settled(tail, tailEntries(items, []), options)

const unseenCount = (tail: TailState, items: readonly MainTimelineItem[]) =>
  unseen(tail, tailEntries(items, []))

const base = { sessionId: "m", seq: 0, at: 0 }

const web = (id: string): MainTimelineItem => ({
  ...base,
  kind: "person",
  id,
  author: { kind: "web" },
  text: id,
  images: [],
  files: [],
})

const channel = (id: string): MainTimelineItem => ({
  ...base,
  kind: "person",
  id,
  author: {
    kind: "channel",
    channel: "Discord",
    place: "DM",
    name: "Alice",
    handle: "alice",
    owner: true,
    bot: false,
  },
  text: id,
  images: [],
  files: [],
})

const reply = (id: string): MainTimelineItem => ({
  ...base,
  kind: "reply",
  id,
  text: id,
  interrupted: false,
  undelivered: [],
})

describe("nearTail", () => {
  it("is true within the slack of the end and false above it", () => {
    expect(nearTail({ scrollHeight: 1000, scrollTop: 500, clientHeight: 500 })).toBe(true)
    expect(nearTail({ scrollHeight: 1000, scrollTop: 420, clientHeight: 500 })).toBe(true)
    expect(nearTail({ scrollHeight: 1000, scrollTop: 400, clientHeight: 500 })).toBe(false)
  })
})

describe("itemsAfter", () => {
  const items = [web("a"), reply("b"), reply("c")]

  it("returns what follows the known item", () => {
    expect(itemsAfter(items, "a").map((item) => item.id)).toEqual(["b", "c"])
    expect(itemsAfter(items, "c")).toEqual([])
  })

  it("returns nothing for an unknown or missing item", () => {
    expect(itemsAfter(items, "zzz")).toEqual([])
    expect(itemsAfter(items, undefined)).toEqual([])
  })
})

describe("isOwnMessage", () => {
  it("is true only for a message the owner sent from the Web UI", () => {
    expect(isOwnMessage(web("a"))).toBe(true)
    expect(isOwnMessage(channel("a"))).toBe(false)
    expect(isOwnMessage(reply("a"))).toBe(false)
  })
})

describe("scrolledTo", () => {
  const view = (scrollTop: number, scrollHeight = 1000) => ({
    scrollHeight,
    scrollTop,
    clientHeight: 500,
  })

  it("starts following at the end, and marks what is on screen as seen", () => {
    const away: TailState = { following: false, seenId: "a", lastId: "c" }
    expect(scrolledTo(away, 100, view(500))).toEqual({ following: true, seenId: "c", lastId: "c" })
  })

  it("stops following when the reader scrolls up away from the end, and keeps what was seen", () => {
    const at: TailState = { following: true, seenId: "c", lastId: "c" }
    expect(scrolledTo(at, 500, view(200))).toEqual({ following: false, seenId: "c", lastId: "c" })
  })

  it("keeps following when the content grew under a still reader", () => {
    const at: TailState = { following: true, seenId: "c", lastId: "c" }
    expect(scrolledTo(at, 500, view(500, 1276))).toBe(at)
  })

  it("keeps following when the position moved down but the end moved further", () => {
    const at: TailState = { following: true, seenId: "c", lastId: "c" }
    expect(scrolledTo(at, 100, view(300, 1276))).toBe(at)
  })

  it("returns the same state when nothing changes", () => {
    const at: TailState = { following: true, seenId: "c", lastId: "c" }
    const away: TailState = { following: false, seenId: "a", lastId: "c" }
    expect(scrolledTo(at, 400, view(500))).toBe(at)
    expect(scrolledTo(away, 500, view(200))).toBe(away)
  })
})

describe("followedTail", () => {
  it("follows again and sees everything that was drawn", () => {
    expect(followedTail({ following: false, seenId: "a", lastId: "c" })).toEqual({
      following: true,
      seenId: "c",
      lastId: "c",
    })
  })
})

describe("itemsSettled", () => {
  it("pins to the end while following", () => {
    const settled = itemsSettled(INITIAL_TAIL, [web("a"), reply("b")])
    expect(settled.pin).toBe(true)
    expect(settled.tail).toEqual({ following: true, seenId: "b", lastId: "b" })
  })

  it("returns the same state when following and nothing is new", () => {
    const first = itemsSettled(INITIAL_TAIL, [reply("a")]).tail
    const again = itemsSettled(first, [reply("a")])
    expect(again.tail).toBe(first)
    expect(again.pin).toBe(true)
  })

  it("does not pin a reply that arrives while the reader is above", () => {
    const away: TailState = { following: false, seenId: "a", lastId: "a" }
    const settled = itemsSettled(away, [web("a"), reply("b")])
    expect(settled.pin).toBe(false)
    expect(settled.tail).toEqual({ following: false, seenId: "a", lastId: "b" })
  })

  it("pins when the owner's own message arrives, wherever the reader is", () => {
    const away: TailState = { following: false, seenId: "a", lastId: "a" }
    const settled = itemsSettled(away, [reply("a"), reply("b"), web("c")])
    expect(settled.pin).toBe(true)
    expect(settled.tail).toEqual({ following: true, seenId: "c", lastId: "c" })
  })

  it("does not pin for a message from a channel or for older items prepended", () => {
    const away: TailState = { following: false, seenId: "b", lastId: "b" }
    expect(itemsSettled(away, [reply("a"), reply("b"), channel("c")]).pin).toBe(false)
    expect(itemsSettled(away, [web("old"), reply("a"), reply("b")]).pin).toBe(false)
  })
})

describe("unseenCount", () => {
  const items = [reply("a"), reply("b"), reply("c"), reply("d")]

  it("counts the items added after the last one seen while away", () => {
    expect(unseenCount({ following: false, seenId: "b", lastId: "d" }, items)).toBe(2)
  })

  it("is zero while following, and ignores items prepended before the seen one", () => {
    expect(unseenCount({ following: true, seenId: "d", lastId: "d" }, items)).toBe(0)
    expect(unseenCount({ following: false, seenId: "d", lastId: "d" }, items)).toBe(0)
    expect(
      unseenCount({ following: false, seenId: "b", lastId: "b" }, [
        reply("z"),
        ...items.slice(0, 2),
      ]),
    ).toBe(0)
  })

  it("counts every shown entry when the last seen item is no longer held", () => {
    expect(unseenCount({ following: false, seenId: "gone", lastId: "d" }, items)).toBe(4)
  })
})

describe("pending messages in the tail", () => {
  const pending = (id: string, author: MainPendingMessage["author"]): MainPendingMessage => ({
    id,
    sessionId: "m",
    at: 0,
    mode: "steer",
    author,
    text: id,
    images: [],
    files: [],
  })

  it("lists the pending messages after the items and marks the owner's own", () => {
    const entries = tailEntries(
      [reply("a")],
      [
        pending("p", { kind: "web" }),
        pending(
          "q",
          channel("c").kind === "person"
            ? (channel("c") as { author: MainPendingMessage["author"] }).author
            : { kind: "web" },
        ),
      ],
    )
    expect(entries).toEqual([
      { id: "a", own: false },
      { id: "p", own: true },
      { id: "q", own: false },
    ])
  })

  it("pins when the owner's own pending message appears", () => {
    const away: TailState = { following: false, seenId: "a", lastId: "a" }
    const entries = tailEntries([reply("a")], [pending("p", { kind: "web" })])
    expect(settled(away, entries).pin).toBe(true)
  })

  it("starts the unread line at an incoming pending message after the seen item", () => {
    const away: TailState = { following: false, seenId: "a", lastId: "a" }
    const entries = tailEntries(
      [reply("a")],
      [
        pending("p", {
          kind: "channel",
          channel: "Discord",
          place: "DM",
          name: "Alice",
          handle: "alice",
          owner: false,
          bot: false,
        }),
      ],
    )
    expect(unseen(away, entries)).toBe(1)
    expect(unreadStart(away, entries)).toBe("p")
  })
})

describe("unreadStart", () => {
  const entries = [
    { id: "a", own: false },
    { id: "b", own: false },
    { id: "c", own: false },
  ]

  it("is the first item after the one seen while away", () => {
    expect(unreadStart({ following: false, seenId: "a", lastId: "c" }, entries)).toBe("b")
  })

  it("is undefined while following and when everything is seen, and keeps unread items without the seen one", () => {
    expect(unreadStart({ following: true, seenId: "a", lastId: "c" }, entries)).toBeUndefined()
    expect(unreadStart({ following: false, seenId: "c", lastId: "c" }, entries)).toBeUndefined()
    expect(unreadStart({ following: false, seenId: "gone", lastId: "c" }, entries)).toBe("a")
  })

  it("treats every item as unread when nothing was seen yet and the reader is away", () => {
    expect(
      unseenCount({ following: false, seenId: undefined, lastId: "c" }, [
        reply("a"),
        reply("b"),
        reply("c"),
      ]),
    ).toBe(3)
    expect(unreadStart({ following: false, seenId: undefined, lastId: "c" }, entries)).toBe("a")
  })
})

describe("a hidden tab", () => {
  it("marks the history already there on the first load as read even when hidden", () => {
    const result = itemsSettled(INITIAL_TAIL, [web("a"), reply("b")], {
      hidden: true,
      initial: true,
    })
    expect(result).toEqual({
      tail: { following: true, seenId: "b", lastId: "b" },
      pin: true,
    })
  })

  it("unfollows without pinning when new items arrive while hidden", () => {
    const at: TailState = { following: true, seenId: "a", lastId: "a" }
    const result = itemsSettled(at, [web("a"), reply("b")], { hidden: true })
    expect(result).toEqual({
      tail: { following: false, seenId: "a", lastId: "b" },
      pin: false,
    })
  })

  it("keeps the unread items after the tab is visible again until the reader returns", () => {
    const hidden = itemsSettled(
      { following: true, seenId: "a", lastId: "a" },
      [reply("a"), reply("b")],
      { hidden: true },
    ).tail
    const entries = tailEntries([reply("a"), reply("b"), reply("c")], [])
    const visible = settled(hidden, entries, { hidden: false })
    expect(visible).toEqual({
      tail: { following: false, seenId: "a", lastId: "c" },
      pin: false,
    })
    expect(unseenCount(hidden, [reply("a"), reply("b"), reply("c")])).toBe(2)
    expect(unreadStart(hidden, entries)).toBe("b")
    expect(unseen(followedTail(hidden), entries)).toBe(0)
    expect(unreadStart(followedTail(hidden), entries)).toBeUndefined()
  })

  it("marks the owner's own message as read and moves to the end while hidden too", () => {
    const away: TailState = { following: false, seenId: "a", lastId: "a" }
    const result = itemsSettled(away, [reply("a"), reply("b"), web("c")], {
      hidden: true,
    })
    expect(result).toEqual({
      tail: { following: true, seenId: "c", lastId: "c" },
      pin: true,
    })
  })

  it("ignores scroll events while hidden", () => {
    const view = (scrollTop: number) => ({
      scrollHeight: 1000,
      scrollTop,
      clientHeight: 500,
    })
    const away: TailState = { following: false, seenId: "a", lastId: "c" }
    expect(scrolledTo(away, 100, view(500), true)).toBe(away)
    const at: TailState = { following: true, seenId: "c", lastId: "c" }
    expect(scrolledTo(at, 500, view(200), true)).toBe(at)
  })
})
