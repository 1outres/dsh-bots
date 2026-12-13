import { describe, expect, it } from "vitest"
import { protonSender } from "../../src/mail/senders/proton"
import { createSentDrafts } from "../../src/mail/state/sent-drafts"
import { createSentMessages } from "../../src/mail/state/sent-messages"
import { mailTools } from "../../src/mail/tools/tools"
import { FOLDERS, SERVICE } from "./support/connector"

const tools = mailTools({
  service: SERVICE,
  folders: FOLDERS,
  describeServerError: (error) => error.message,
  sender: protonSender,
  senderVerification: { en: "Mail whose sender the test service could not verify" },
  sent: createSentMessages({ now: () => 0, keepMs: 1, limit: 1 }),
  sentDrafts: createSentDrafts({ now: () => 0, keepMs: 1, limit: 1 }),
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
      save_message: "allow",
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
      list_addresses: "allow",

      get_draft: "allow",
      create_draft: "allow",
      update_draft: "allow",
      send: "ask",
      reply: "ask",
      forward: "ask",
      trash: "ask",
      untrash: "ask",
      delete_draft: "ask",
      send_draft: "ask",
      delete_folder: "ask",
      delete_label: "ask",
    })
  })

  it("offer saving a message as an EML or HTML file", () => {
    const save = tools.find((tool) => tool.name === "save_message")
    expect(save?.permission).toBe("allow")
    expect(save?.files).toBe("write")
    expect(save?.description).toContain("protonmail_get_message")
    expect(save?.description).toContain("It is not marked as read.")
  })

  it("take a snapshot for every tool that asks, and recheck deletes and the original of a reply or forward", () => {
    const asking = tools.filter((tool) => tool.permission === "ask")
    expect(asking.filter((tool) => tool.snapshot === undefined).map((tool) => tool.name)).toEqual(
      [],
    )
    expect(tools.filter((tool) => tool.recheck !== undefined).map((tool) => tool.name)).toEqual([
      "delete_folder",
      "delete_label",
      "send_draft",
      "reply",
      "forward",
    ])
    expect(tools.filter((tool) => tool.exclusive !== undefined).map((tool) => tool.name)).toEqual([
      "send_draft",
    ])
  })

  it("tell the model the default sender address in the from parameter", () => {
    const descriptionOf = (name: string) => {
      const tool = tools.find((each) => each.name === name)
      if (tool === undefined || !("parameters" in tool) || tool.parameters === undefined) {
        throw new Error(`there is no tool ${name} with parameters`)
      }
      const from = (tool.parameters as { readonly from?: { readonly description?: string } }).from
      if (from?.description === undefined) throw new Error(`there is no from in ${name}`)
      return from.description
    }
    expect(descriptionOf("send")).toContain("Default: the main address")
    for (const name of ["reply", "forward"]) {
      expect(descriptionOf(name)).toContain("To or Cc")
      expect(descriptionOf(name)).toContain("main address")
    }
    for (const name of ["create_draft", "update_draft"]) {
      expect(descriptionOf(name)).toContain("main address")
      expect(descriptionOf(name)).toContain("To or Cc")
    }
    for (const name of ["send", "reply", "forward", "create_draft", "update_draft"]) {
      expect(descriptionOf(name)).toContain("protonmail_list_addresses")
    }
  })

  it("name the service's own tools in their descriptions", () => {
    const search = tools.find((tool) => tool.name === "search")
    expect(search?.description).toContain("protonmail_get_message")
    expect(search?.description).toContain("All Mail")
    expect(tools.find((tool) => tool.name === "create_draft")?.description).toBe(
      "Save a draft (plain text). It is not sent: the user sends it from Proton Mail, or you send it with protonmail_send_draft (asks first; the draft is removed after sending).",
    )
    expect(tools.find((tool) => tool.name === "send")?.description).toContain(
      "To send a saved draft, use protonmail_send_draft instead of sending a copy.",
    )
    expect(tools.find((tool) => tool.name === "send_draft")?.description).toBe(
      "Send a saved draft exactly as it is now (plain text, its attachments, Bcc and reply headers). Refused if the draft changes before approval or has HTML.",
    )
  })
})
