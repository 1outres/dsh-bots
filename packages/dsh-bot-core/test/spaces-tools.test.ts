import { describe, expect, it } from "vitest"
import { SPACE_TOOL_NAMES } from "../src/host/spaces/texts"
import type { BotSessionKind } from "../src/shared/sessions"
import { SPACE_LIMITS, spaceIdOf } from "../src/shared/spaces"
import { call, spacesHarness } from "./support/spaces"

const ID = spaceIdOf("b1", "demo")

async function ready(baseUrl: string | null = "https://dsh.example/") {
  const h = await spacesHarness(baseUrl === null ? {} : { baseUrl })
  await call(h, "space_create", { space: "demo", title: "Demo", pinned: true })
  return h
}

describe("the space tools", () => {
  it("create a Space with a starting page, publish it and list it", async () => {
    const h = await ready()
    expect(new TextDecoder().decode(h.fs.files.get("/home/bot/spaces/demo/index.html"))).toContain(
      "<h1>Demo</h1>",
    )
    const before = JSON.parse((await call(h, "space_list", {})).text)
    expect(before.spaces[0]).toEqual(expect.objectContaining({ revision: null, bytes: 0 }))
    expect(before.storage).toEqual({ usedBytes: 0, limitBytes: SPACE_LIMITS.blobBytesPerBot })
    expect((await call(h, "space_publish", { space: "demo" })).text).toContain(
      "Published revision 1",
    )
    const listed = JSON.parse((await call(h, "space_list", {})).text)
    expect(listed.spaces).toEqual([
      expect.objectContaining({
        space: "demo",
        revision: 1,
        visibility: "owner",
        visitorWrites: false,
        pinned: true,
      }),
    ])
    await expect(call(h, "space_create", { space: "demo", title: "Again" })).rejects.toThrow(
      "already have",
    )
    await expect(call(h, "space_create", { space: "Bad Slug", title: "x" })).rejects.toThrow(
      "space must be",
    )
  })

  it("report the size of the latest revision and every byte the bot keeps", async () => {
    const h = await ready()
    h.fs.write("spaces/demo/index.html", "hello")
    await call(h, "space_publish", { space: "demo" })
    for (let index = 0; index < 2; index += 1) {
      h.fs.write("spaces/demo/data.txt", "x".repeat(100))
      await call(h, "space_publish", { space: "demo" })
    }
    const listed = JSON.parse((await call(h, "space_list", {})).text)
    expect(listed.spaces).toEqual([
      expect.objectContaining({ space: "demo", revision: 3, bytes: 105 }),
    ])
    expect(listed.storage).toEqual({ usedBytes: 105, limitBytes: SPACE_LIMITS.blobBytesPerBot })
  })

  it("switches to a VM server that answers, and back to the last revision", async () => {
    const h = await ready()
    h.fs.write("spaces/demo/index.html", "hello")
    await call(h, "space_publish", { space: "demo" })
    h.ports.add(3000)
    expect(
      (await call(h, "space_serve", { space: "demo", port: 3000, reason: "Serve the demo page" }))
        .text,
    ).toContain("port 3000")
    expect(h.spaces.store.get(ID)?.source).toEqual({ kind: "environment-http", port: 3000 })
    const listed = JSON.parse((await call(h, "space_list", {})).text)
    expect(listed.spaces[0].source).toBe("environment-http:3000")
    expect(
      (await call(h, "space_serve", { space: "demo", port: null, reason: "Back to the revision" }))
        .text,
    ).toContain("revision (1)")
    expect(h.spaces.store.get(ID)?.source).toEqual({ kind: "snapshot", revision: 1 })
    expect(JSON.parse((await call(h, "space_list", {})).text).spaces[0].source).toBe("snapshot")
  })

  it("refuses a port that nothing answers on, and a port that is not a port", async () => {
    const h = await ready()
    await expect(
      call(h, "space_serve", { space: "demo", port: 3000, reason: "Serve the demo page" }),
    ).rejects.toThrow("nothing answers on port 3000")
    expect(h.spaces.store.get(ID)?.source).toEqual({ kind: "snapshot", revision: null })
    for (const port of [0, 65_536, 1.5, "3000"]) {
      await expect(
        call(h, "space_serve", { space: "demo", port, reason: "Serve it" }),
      ).rejects.toThrow("port must be")
    }
  })

  it("always asks for a reason, like the other approved Space tools", async () => {
    const h = await ready()
    h.ports.add(3000)
    await expect(call(h, "space_serve", { space: "demo", port: 3000 })).rejects.toThrow(
      "reason is required",
    )
    await expect(
      call(h, "space_serve", { space: "demo", port: 3000, reason: "  " }),
    ).rejects.toThrow("reason is empty")
    expect(h.spaces.store.get(ID)?.source).toEqual({ kind: "snapshot", revision: null })
  })

  it("refuses space_publish while a Space is served from the VM", async () => {
    const h = await ready()
    h.ports.add(3000)
    await call(h, "space_serve", { space: "demo", port: 3000, reason: "Serve the demo page" })
    await expect(call(h, "space_publish", { space: "demo" })).rejects.toThrow(
      "space_serve with port: null first",
    )
  })

  it("asks the owner for a VM server unless they started the turn", async () => {
    const h = await ready()
    h.ports.add(3000)
    h.turn = { startedBy: "other", mixed: false }
    await call(h, "space_serve", { space: "demo", port: 3000, reason: "Serve the demo page" })
    expect(h.approvals.serve.asked).toHaveLength(1)
    expect(h.approvals.serve.asked[0]?.question.en).toContain("port 3000")
    expect(h.approvals.serve.asked[0]?.question.ja).toContain("port 3000")
    h.ports.add(3001)
    h.approvals.serve.answer = "rejected"
    await expect(
      call(h, "space_serve", { space: "demo", port: 3001, reason: "Serve on another port" }),
    ).rejects.toThrow("your owner declined")
    h.turn = { startedBy: "owner", mixed: false }
    const asked = h.approvals.serve.asked.length
    await call(h, "space_serve", { space: "demo", port: 3001, reason: "Serve on another port" })
    expect(h.approvals.serve.asked).toHaveLength(asked)
  })

  it("list nothing before the bot made a Space", async () => {
    const h = await spacesHarness()
    expect(JSON.parse((await call(h, "space_list", {})).text)).toEqual({
      spaces: [],
      storage: { usedBytes: 0, limitBytes: SPACE_LIMITS.blobBytesPerBot },
    })
  })

  it("lists violations instead of publishing, and keeps 5 revisions", async () => {
    const h = await ready()
    h.fs.write("spaces/demo/_dsh/tool.js", "x")
    expect((await call(h, "space_publish", { space: "demo" })).text).toContain(
      "- _dsh uses the reserved name _dsh",
    )
    h.fs.files.delete("/home/bot/spaces/demo/_dsh/tool.js")
    for (let index = 0; index < 7; index += 1) {
      h.fs.write("spaces/demo/index.html", `v${index}`)
      await call(h, "space_publish", { space: "demo" })
    }
    expect(h.spaces.store.revisions(ID).map((revision) => revision.number)).toEqual([7, 6, 5, 4, 3])
    expect(h.io.blobs.size).toBe(5)
  })

  it("reads the files of a revision one at a time", async () => {
    const h = await ready()
    for (let index = 0; index < 5; index += 1) h.fs.write(`spaces/demo/f${index}.txt`, "x")
    const readBytes = h.fs.readBytes.bind(h.fs)
    let active = 0
    let most = 0
    h.fs.readBytes = async (target, signal, maxBytes) => {
      active += 1
      most = Math.max(most, active)
      await new Promise((done) => setTimeout(done, 5))
      const data = await readBytes(target, signal, maxBytes)
      active -= 1
      return data
    }
    await call(h, "space_publish", { space: "demo" })
    expect(most).toBe(1)
  })

  it("hide other bots' Spaces behind no such space", async () => {
    const h = await ready()
    await expect(call(h, "space_publish", { space: "demo" }, "b2")).rejects.toThrow("no such space")
    await expect(call(h, "space_publish", { space: "nope" })).rejects.toThrow("no such space")
  })

  it("offer building in every working session, and links, publicity and deletion in Main and Web only", async () => {
    const h = await ready()
    const offered = (kind: BotSessionKind) => {
      h.kind = kind
      return SPACE_TOOL_NAMES.filter((tool) => h.spaces.tools.available("b1", "sealed", "s1", tool))
    }
    const building = [
      "space_create",
      "space_publish",
      "space_serve",
      "space_update",
      "space_list",
      "space_kv_get",
      "space_kv_set",
      "space_post",
    ]
    expect(offered("main")).toEqual([...SPACE_TOOL_NAMES])
    expect(offered("web")).toEqual([...SPACE_TOOL_NAMES])
    expect(offered("delegated")).toEqual(building)
    expect(offered("schedule")).toEqual(building)
    expect(offered("subagent")).toEqual([])
    expect(offered("curator")).toEqual([])
    h.kind = "main"
    expect(h.spaces.tools.available("b1", "forged", "s1", "space_list")).toBe(false)
  })

  it("build Spaces in a session the Main started and in a separate schedule run", async () => {
    for (const kind of ["delegated", "schedule"] as const) {
      const h = await spacesHarness()
      h.kind = kind
      await call(h, "space_create", { space: "demo", title: "Demo" })
      expect((await call(h, "space_publish", { space: "demo" })).text).toContain(
        "Published revision 1",
      )
      await call(h, "space_update", { space: "demo", pinned: true })
      await call(h, "space_kv_set", { space: "demo", entries: [{ key: "a", value: 1 }] })
      expect((await call(h, "space_kv_get", { space: "demo", key: "a" })).text).toBe(
        '{"key":"a","value":1}',
      )
      expect((await call(h, "space_post", { space: "demo", name: "ping" })).text).toContain(
        "No page",
      )
      expect(JSON.parse((await call(h, "space_list", {})).text).spaces).toEqual([
        expect.objectContaining({ space: "demo", revision: 1, pinned: true }),
      ])
    }
  })

  it("refuse the owner's Space tools in a session the Main started, and change nothing", async () => {
    const h = await ready()
    h.kind = "delegated"
    for (const [tool, args] of [
      ["space_link", { space: "demo", reason: "to check" }],
      ["space_visibility", { space: "demo", visibility: "public", reason: "to share" }],
      ["space_visitor_writes", { space: "demo", allowed: true, reason: "a form" }],
      ["space_delete", { space: "demo" }],
    ] as const) {
      await expect(call(h, tool, args)).rejects.toThrow(
        `${tool} works only in your Main session and the sessions your owner opens`,
      )
    }
    expect(h.approvals.link.asked).toEqual([])
    expect(h.approvals.visibility.asked).toEqual([])
    expect(h.spaces.store.list("b1")).toEqual([
      expect.objectContaining({ slug: "demo", visibility: "owner", visitorWrites: false }),
    ])
    h.kind = "subagent"
    await expect(call(h, "space_list", {})).rejects.toThrow(
      "space_list works only in your Main session, the sessions your owner opens, the sessions your Main session starts and your separate schedule runs",
    )
  })

  it("delete only in a turn the owner started", async () => {
    const h = await ready()
    h.turn = { startedBy: "other", mixed: false }
    await expect(call(h, "space_delete", { space: "demo" })).rejects.toThrow(
      "only when your owner asks",
    )
    h.turn = { startedBy: "owner", mixed: false }
    expect((await call(h, "space_delete", { space: "demo" })).text).toContain("Deleted")
    expect(h.spaces.store.list("b1")).toEqual([])
  })

  it("make links without approval in a turn the owner started, with approval otherwise", async () => {
    const h = await ready()
    expect((await call(h, "space_link", { space: "demo", reason: "to check" })).text).toMatch(
      /^Link \(works until .*\): https:\/\/dsh\.example\/bot-spaces\/v\/[A-Za-z0-9_-]{43}\/$/,
    )
    expect(h.approvals.link.asked).toHaveLength(0)
    h.turn = { startedBy: "other", mixed: false }
    h.approvals.link.answer = "rejected"
    await expect(call(h, "space_link", { space: "demo", reason: "visitor" })).rejects.toThrow(
      "declined",
    )
    expect(h.spaces.access.links(ID)).toHaveLength(1)
    h.approvals.link.answer = "approved"
    await call(h, "space_link", { space: "demo", reason: "visitor" })
    expect(h.approvals.link.asked).toHaveLength(2)
    expect(h.approvals.link.asked[0]?.detail.en).not.toContain("shared with other people")
    expect(h.spaces.access.links(ID)).toHaveLength(2)
  })

  it("refuse links without a public base URL", async () => {
    const h = await ready(null)
    await expect(call(h, "space_link", { space: "demo", reason: "x" })).rejects.toThrow(
      "outside links are off",
    )
    const made = await call(h, "space_visibility", {
      space: "demo",
      visibility: "public",
      reason: "show",
    })
    expect(made.text).toContain("is public. outside links are off")
  })

  it("make a Space public without approval in a turn the owner started, with approval otherwise", async () => {
    const h = await ready()
    expect(
      (await call(h, "space_visibility", { space: "demo", visibility: "public", reason: "show" }))
        .text,
    ).toContain("https://dsh.example/bot-spaces/v/")
    expect(h.approvals.visibility.asked).toHaveLength(0)
    expect(
      (await call(h, "space_visibility", { space: "demo", visibility: "owner", reason: "done" }))
        .text,
    ).toContain("owner only")
    h.turn = { startedBy: "other", mixed: false }
    h.approvals.visibility.answer = "withdrawn"
    await expect(
      call(h, "space_visibility", { space: "demo", visibility: "public", reason: "show" }),
    ).rejects.toThrow("withdrawn")
    h.approvals.visibility.answer = "approved"
    expect(
      (await call(h, "space_visibility", { space: "demo", visibility: "public", reason: "show" }))
        .text,
    ).toContain("https://dsh.example/bot-spaces/v/")
    expect(h.approvals.visibility.asked[1]?.question.en).toContain('Make the Space "Demo" public?')
    expect(h.approvals.visibility.asked).toHaveLength(2)
  })

  it("let visitors write without approval in a turn the owner started, with approval otherwise", async () => {
    const h = await ready()
    await call(h, "space_visitor_writes", { space: "demo", allowed: true, reason: "poll" })
    expect(h.spaces.store.get(ID)?.visitorWrites).toBe(true)
    expect(h.approvals.visitorWrites.asked).toHaveLength(0)
    await call(h, "space_visitor_writes", { space: "demo", allowed: false, reason: "stop" })
    expect(h.spaces.store.get(ID)?.visitorWrites).toBe(false)
    h.turn = { startedBy: "other", mixed: false }
    h.approvals.visitorWrites.answer = "rejected"
    await expect(
      call(h, "space_visitor_writes", { space: "demo", allowed: true, reason: "poll" }),
    ).rejects.toThrow("declined")
    expect(h.spaces.store.get(ID)?.visitorWrites).toBe(false)
    h.approvals.visitorWrites.answer = "approved"
    await call(h, "space_visitor_writes", { space: "demo", allowed: true, reason: "poll" })
    expect(h.spaces.store.get(ID)?.visitorWrites).toBe(true)
    expect(h.approvals.visitorWrites.asked).toHaveLength(2)
  })

  it("read and write the store, refusing bad entries whole", async () => {
    const h = await ready()
    await call(h, "space_kv_set", {
      space: "demo",
      entries: [
        { key: "a", value: 1 },
        { key: "b/c", value: { x: true } },
      ],
    })
    expect(JSON.parse((await call(h, "space_kv_get", { space: "demo", key: "a" })).text)).toEqual({
      key: "a",
      value: 1,
    })
    expect(
      JSON.parse((await call(h, "space_kv_get", { space: "demo", prefix: "b/" })).text).entries,
    ).toEqual([{ key: "b/c", value: { x: true } }])
    await expect(
      call(h, "space_kv_set", {
        space: "demo",
        entries: [
          { key: "ok", value: 1 },
          { key: "bad key", value: 2 },
        ],
      }),
    ).rejects.toThrow("not a valid key")
    expect((await call(h, "space_kv_get", { space: "demo", key: "ok" })).text).toBe(
      '"ok" is not set.',
    )
    await call(h, "space_kv_set", { space: "demo", delete: ["a"] })
    expect((await call(h, "space_kv_get", { space: "demo", key: "a" })).text).toBe(
      '"a" is not set.',
    )
    expect((await call(h, "space_post", { space: "demo", name: "hi" })).text).toContain("No page")
  })

  it("forget the Spaces of deleted bots with their blobs", async () => {
    const h = await ready()
    await call(h, "space_publish", { space: "demo" })
    h.bots.delete("b1")
    await h.spaces.manager.forget((botId) => h.bots.has(botId))
    expect(h.spaces.store.list()).toEqual([])
    expect(h.io.blobs.size).toBe(0)
  })
})
