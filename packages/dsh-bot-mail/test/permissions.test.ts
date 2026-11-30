import { describe, expect, it } from "vitest"
import { protonSender } from "../src/senders/proton"
import { createSentMessages } from "../src/state/sent-messages"
import { mailTools } from "../src/tools/tools"
import { FOLDERS, SERVICE } from "./support/connector"

const tools = mailTools({
  service: SERVICE,
  folders: FOLDERS,
  describeServerError: (error) => error.message,
  sender: protonSender,
  senderVerification: { en: "Mail whose sender the test service could not verify" },
  sent: createSentMessages({ now: () => 0, keepMs: 1, limit: 1 }),
  now: () => 0,
  newId: () => "x",
})

describe("the mail tools", () => {
  it("have the names and default permissions of the Proton Mail spec (5.1)", () => {
    expect(Object.fromEntries(tools.map((tool) => [tool.name, tool.permission]))).toEqual({
      search: "allow",
      get_message: "allow",
      get_thread: "allow",
      get_attachment: "allow",
      list_folders: "allow",
      move: "allow",
      add_label: "allow",
      remove_label: "allow",
      mark: "allow",
      create_folder: "allow",
      create_label: "allow",
      rename_folder: "allow",
      rename_label: "allow",
      list_drafts: "allow",
      get_draft: "allow",
      create_draft: "allow",
      update_draft: "allow",
      send: "ask",
      reply: "ask",
      forward: "ask",
      trash: "ask",
      untrash: "ask",
      delete_draft: "ask",
      delete_folder: "ask",
      delete_label: "ask",
    })
  })

  it("take a snapshot for every tool that asks, and recheck deletes and the original of a reply or forward", () => {
    const asking = tools.filter((tool) => tool.permission === "ask")
    expect(asking.filter((tool) => tool.snapshot === undefined).map((tool) => tool.name)).toEqual(
      [],
    )
    expect(tools.filter((tool) => tool.recheck !== undefined).map((tool) => tool.name)).toEqual([
      "delete_folder",
      "delete_label",
      "reply",
      "forward",
    ])
  })

  it("name the service's own tools in their descriptions", () => {
    const search = tools.find((tool) => tool.name === "search")
    expect(search?.description).toContain("protonmail_get_message")
    expect(search?.description).toContain("All Mail")
  })
})
