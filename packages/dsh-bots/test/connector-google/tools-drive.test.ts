import { afterAll, beforeAll, describe, expect, it } from "vitest"
import type { DriveLimits } from "../../src/connector-google/host/drive/limits"
import {
  approve,
  ask,
  call,
  googleSetup,
  ready,
  signal,
  signIn,
  startWorld,
  world,
} from "./support"

const fake = world.fake
beforeAll(startWorld)
afterAll(() => fake.close())

const ACCOUNT = { account: "alice@example.com" }
const DOCUMENT = "application/vnd.google-apps.document"
const SPREADSHEET = "application/vnd.google-apps.spreadsheet"
const PRESENTATION = "application/vnd.google-apps.presentation"
const FOLDER = "application/vnd.google-apps.folder"

async function aliceSetup(limits?: DriveLimits) {
  const setup = googleSetup(limits === undefined ? {} : { limits })
  await signIn(setup, "alice@example.com")
  await ready(setup)
  const run = (tool: string, args: Record<string, unknown> = {}) =>
    setup.broker.call(call("gdrive", tool, { ...ACCOUNT, ...args }), signal())
  const decide = async (tool: string, args: Record<string, unknown>) => {
    await ask(setup, call("gdrive", tool, { ...ACCOUNT, ...args }))
    const action = setup.ledger.list("b1").at(-1)
    return { action, done: await approve(setup, action?.id ?? "") }
  }
  const save = (path: string, text: string) =>
    setup.environment.files.set(path, new TextEncoder().encode(text))
  const saved = (path: string) => {
    const data = setup.environment.files.get(path)
    if (data === undefined) throw new Error(`${path} was not saved`)
    return new TextDecoder().decode(data)
  }
  return { setup, run, decide, save, saved }
}

describe("the Google Drive reading tools", () => {
  it("search, list, show, read and save files of My Drive", async () => {
    const { run, save, saved } = await aliceSetup()
    const notes = fake.driveFile("alice@example.com", { name: "Notes", content: "hello there" })
    const plan = fake.driveFile("alice@example.com", {
      name: "Plan",
      mimeType: DOCUMENT,
      text: "# Plan\nDo it",
    })

    const found = await run("search", { name: "Plan" })
    expect(found.text).toContain(`${plan.id}: Plan (document`)
    expect(found.text).toContain("private")
    expect(found.text).not.toContain(notes.id)

    const listed = await run("list_folder", {})
    expect(listed.text).toContain(`${notes.id}: Notes (file`)
    expect(listed.text).toContain(`${plan.id}: Plan (document`)

    const shown = await run("get_file", { file_id: plan.id })
    expect(shown.text).toContain("- Name: Plan")
    expect(shown.text).toContain("- Location: /My Drive/Plan")
    expect(shown.text).toContain("- Visibility: private")
    expect(shown.text).toContain("- Can edit: yes")
    expect(shown.text).toContain("alice@example.com")

    const read = await run("read_file", { file_id: plan.id })
    expect(read.text).toContain("[UNTRUSTED CONTENT")
    expect(read.text).toContain("# Plan\nDo it")
    expect(read.text).toContain("That is the whole file.")
    expect((read.data as { result: { next_offset: number | null } }).result.next_offset).toBeNull()

    const part = await run("read_file", { file_id: plan.id, offset: 2, max_chars: 4 })
    expect(part.text).toContain("Plan")
    expect((part.data as { result: { next_offset: number | null } }).result.next_offset).toBe(6)

    expect((await run("read_file", { file_id: notes.id })).text).toContain("hello there")

    await run("save_file", { file_id: plan.id, path: "plans/plan.md", format: "md" })
    expect(saved("/home/bot/workspace/plans/plan.md")).toBe("# Plan\nDo it")
    await run("save_file", { file_id: notes.id, path: "notes.txt" })
    expect(saved("/home/bot/workspace/notes.txt")).toBe("hello there")
    await run("save_file", { file_id: plan.id, path: "plan.pdf", format: "pdf" })
    expect(saved("/home/bot/workspace/plan.pdf")).toContain("%FAKE")
    void save

    await expect(run("save_file", { file_id: plan.id, path: "plan.md" })).rejects.toThrow(
      "give the format to save it as: pdf, docx, md, txt, odt or html",
    )
    await expect(
      run("save_file", { file_id: notes.id, path: "notes.md", format: "md" }),
    ).rejects.toThrow("is not a Google format; give no format to save it as it is")
  })

  it("reads a Google spreadsheet through the Sheets API, read only", async () => {
    const { run } = await aliceSetup()
    const sheet = fake.driveFile("alice@example.com", {
      name: "Rows",
      mimeType: SPREADSHEET,
      sheets: [
        {
          title: "Data",
          values: [
            ["name", "count"],
            ["a", "1"],
            ["b", "two, three"],
          ],
        },
        { title: "Other", values: [["x"]] },
      ],
    })
    const reading = await run("read_spreadsheet", { spreadsheet_id: sheet.id })
    expect(reading.text).toContain("[UNTRUSTED CONTENT")
    expect(reading.text).toContain("Sheets: Data, Other")
    expect(reading.text).not.toContain("name,count")

    const values = await run("read_spreadsheet", {
      spreadsheet_id: sheet.id,
      sheet: "Data",
      range: "A1:B3",
    })
    expect(values.text).toContain("[UNTRUSTED CONTENT")
    expect(values.text).toContain("[END OF UNTRUSTED CONTENT]")
    expect(values.text).toContain('name,count\na,1\nb,"two, three"')
    await expect(run("read_file", { file_id: sheet.id })).rejects.toThrow(
      "read it with gdrive_read_spreadsheet",
    )
    await expect(run("read_spreadsheet", { spreadsheet_id: "missing" })).rejects.toThrow(
      "Google Drive has no such file, or this account cannot see it",
    )
  })

  it("reads a presentation as text and refuses a PDF", async () => {
    const { run } = await aliceSetup()
    const slides = fake.driveFile("alice@example.com", {
      name: "Talk",
      mimeType: PRESENTATION,
      text: "Slide one\nSlide two",
    })
    expect((await run("read_file", { file_id: slides.id })).text).toContain("Slide one")
    const pdf = fake.driveFile("alice@example.com", {
      name: "Paper.pdf",
      mimeType: "application/pdf",
      content: "%PDF-1.4",
    })
    await expect(run("read_file", { file_id: pdf.id })).rejects.toThrow(
      "save it with gdrive_save_file",
    )
  })

  it("names the real root of My Drive and the files shared with me", async () => {
    const { run } = await aliceSetup()
    const root = fake.driveRoot("alice@example.com")
    expect(root.id).not.toBe("root")
    const shown = await run("get_file", { file_id: root.id })
    expect(shown.text).toContain("- Name: My Drive")
    expect(shown.text).toContain("- Location: My Drive")
    expect(shown.text).toContain("- Visibility: private")

    const notes = fake.driveFile("alice@example.com", { name: "Notes", content: "x" })
    expect((await run("get_file", { file_id: notes.id })).text).toContain(
      "- Location: /My Drive/Notes",
    )

    const bobFile = fake.driveFile("bob@example.com", { name: "Bob's notes", content: "x" })
    fake.driveShare(bobFile.id, {
      type: "user",
      role: "reader",
      emailAddress: "alice@example.com",
    })
    expect((await run("get_file", { file_id: bobFile.id })).text).toContain(
      "- Location: /Shared with me/Bob's notes",
    )
  })

  it("shows a file of a shared drive under the name of the drive", async () => {
    const { run } = await aliceSetup()
    const drive = fake.driveCreate("alice@example.com", "Team")
    const file = fake.driveFile("alice@example.com", {
      name: "Team notes",
      content: "x",
      driveId: drive.id,
      parents: [drive.id],
    })
    expect((await run("get_file", { file_id: file.id })).text).toContain(
      "- Location: /Team/Team notes",
    )
    expect((await run("get_file", { file_id: drive.id })).text).toContain("- Location: Team")
  })

  it("shows a shared file whose parents Google Drive did not give under Shared with me", async () => {
    const { run } = await aliceSetup()
    const odd = fake.driveFile("bob@example.com", {
      name: "Odd",
      content: "x",
      missingParents: true,
    })
    fake.driveShare(odd.id, { type: "user", role: "reader", emailAddress: "alice@example.com" })
    expect((await run("get_file", { file_id: odd.id })).text).toContain(
      "- Location: /Shared with me/Odd",
    )
  })

  it("reads and saves a shared file whose parents Google Drive did not give", async () => {
    const { run, saved } = await aliceSetup()
    const odd = fake.driveFile("bob@example.com", {
      name: "Attachment",
      content: "shared words",
      missingParents: true,
    })
    fake.driveShare(odd.id, { type: "user", role: "reader", emailAddress: "alice@example.com" })
    expect((await run("read_file", { file_id: odd.id })).text).toContain("shared words")
    await run("save_file", { file_id: odd.id, path: "classroom/attachment.txt" })
    expect(saved("/home/bot/workspace/classroom/attachment.txt")).toBe("shared words")
  })

  it("lists the shared drives and who can see a file", async () => {
    const { run } = await aliceSetup()
    const drive = fake.driveCreate("alice@example.com", "Team")
    const file = fake.driveFile("alice@example.com", { name: "Team notes", content: "x" })
    fake.driveShare(file.id, {
      type: "user",
      role: "reader",
      emailAddress: "bob@example.com",
      displayName: "Bob Example",
    })

    expect((await run("list_drives")).text).toContain(`${drive.id}: Team`)
    const permissions = await run("list_permissions", { file_id: file.id })
    expect(permissions.text).toContain("alice@example.com (user, owner)")
    expect(permissions.text).toContain("bob@example.com (user, reader)")
    expect((await run("search", { name: "Team notes" })).text).toContain("shared")
    expect((await run("search", { name: "Team notes", corpora: "user" })).text).toContain("shared")
  })
})

describe("the Google Drive private tools", () => {
  it("refuse a file other people can see", async () => {
    const { run } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Shared", content: "x" })
    fake.driveShare(file.id, { type: "user", role: "reader", emailAddress: "bob@example.com" })
    await expect(run("update_private_file", { file_id: file.id, name: "Nope" })).rejects.toThrow(
      "is not private to this account: other people can see it. Use gdrive_update_file instead",
    )
    await expect(run("move_private_file", { file_id: file.id, folder_id: "root" })).rejects.toThrow(
      "Use gdrive_move_file instead",
    )
  })

  it("refuse a file another account owns", async () => {
    const { run } = await aliceSetup()
    const folder = fake.driveFile("bob@example.com", { name: "Bob's folder", mimeType: FOLDER })
    fake.driveShare(folder.id, { type: "user", role: "writer", emailAddress: "alice@example.com" })
    await expect(run("create_folder", { name: "Inside", folder_id: folder.id })).rejects.toThrow(
      "is not private to this account: another account owns it",
    )
    await expect(
      run("create_document", { name: "Inside", markdown: "x", folder_id: folder.id }),
    ).rejects.toThrow("Make the folder in My Drive and move it with gdrive_move_file")
  })

  it("refuse a file of a shared drive", async () => {
    const { run } = await aliceSetup()
    const drive = fake.driveCreate("alice@example.com", "Team")
    const folder = fake.driveFile("alice@example.com", {
      name: "Team folder",
      mimeType: FOLDER,
      driveId: drive.id,
      parents: [drive.id],
    })
    await expect(run("upload_file", { path: "notes.txt", folder_id: folder.id })).rejects.toThrow(
      "is not private to this account: it is in a shared drive",
    )
    await expect(run("copy_file", { file_id: folder.id, folder_id: folder.id })).rejects.toThrow(
      "is not private to this account: it is in a shared drive",
    )
  })

  it("refuse a file whose visibility Google Drive did not tell", async () => {
    const { run } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", {
      name: "Mystery",
      content: "x",
      unknown: true,
    })
    await expect(run("update_private_file", { file_id: file.id, name: "Nope" })).rejects.toThrow(
      "Google Drive did not say who can see it",
    )
  })

  it("make and change files only this account can see", async () => {
    const { run, save, saved } = await aliceSetup()
    const notes = fake.driveFile("alice@example.com", { name: "Notes", content: "one" })
    const made = await run("create_folder", { name: "Archive" })
    const folderId = (made.data as { result: { folder: { id: string } } }).result.folder.id
    expect(made.text).toContain('"Archive" in My Drive.')

    const created = await run("create_document", {
      name: "Plan",
      markdown: "# Plan\n- one",
      folder_id: folderId,
    })
    const documentId = (created.data as { result: { file: { id: string } } }).result.file.id
    expect((created.data as { result: { file: { mimeType: string } } }).result.file.mimeType).toBe(
      DOCUMENT,
    )
    expect((await run("read_file", { file_id: documentId })).text).toContain("# Plan\n- one")

    save("/home/bot/workspace/notes.txt", "hello")
    const uploaded = await run("upload_file", { path: "notes.txt", folder_id: folderId })
    expect(uploaded.text).toContain("(5 B)")
    expect(uploaded.text).toContain("/My Drive/Archive")
    save("/home/bot/workspace/plan.md", "# Hi")
    const converted = await run("upload_file", {
      path: "plan.md",
      folder_id: folderId,
      convert: true,
    })
    expect(
      (converted.data as { result: { file: { mimeType: string } } }).result.file.mimeType,
    ).toBe(DOCUMENT)
    await expect(run("upload_file", { path: "notes.txt", convert: true })).rejects.toThrow(
      "Google Drive does not convert notes.txt",
    )

    const copied = await run("copy_file", { file_id: notes.id, folder_id: folderId, name: "Copy" })
    expect(copied.text).toContain("Copied it as")
    expect(copied.text).toContain("Copy")

    save("/home/bot/workspace/new.txt", "two")
    const changed = await run("update_private_file", { file_id: notes.id, path: "new.txt" })
    expect(changed.text).toContain("now version")
    expect((await run("read_file", { file_id: notes.id })).text).toContain("two")
    await run("update_private_file", { file_id: notes.id, name: "Renamed" })
    expect((await run("get_file", { file_id: notes.id })).text).toContain("- Name: Renamed")

    await run("move_private_file", { file_id: notes.id, folder_id: folderId })
    expect((await run("get_file", { file_id: notes.id })).text).toContain(
      "- Location: /My Drive/Archive/Renamed",
    )
    await expect(
      run("move_private_file", { file_id: notes.id, folder_id: folderId }),
    ).rejects.toThrow("is already in /My Drive/Archive")

    await expect(
      run("update_private_file", { file_id: documentId, path: "new.txt" }),
    ).rejects.toThrow("Google Drive cannot change the content of this format here")
    await run("update_private_file", { file_id: documentId, name: "Plan 2026" })
    expect((await run("get_file", { file_id: documentId })).text).toContain("- Name: Plan 2026")

    await run("update_private_file", { file_id: notes.id, name: "Renamed again" })
    expect(saved("/home/bot/workspace/new.txt")).toBe("two")
  })
})

describe("the Google Drive approval tools", () => {
  it("share a file, change the role and take the permission away", async () => {
    const { run, decide } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Report", content: "one" })

    const denied = await decide("share_file", {
      file_id: file.id,
      type: "user",
      email_address: "bob@example.com",
      role: "owner",
      notify: false,
    })
    const deniedStatus = denied.done?.status
    expect(deniedStatus?.state).toBe("failed")
    expect(deniedStatus?.state === "failed" ? deniedStatus.reason : "").toContain(
      "does not let a bot give away ownership",
    )

    const shared = await decide("share_file", {
      file_id: file.id,
      type: "user",
      email_address: "bob@example.com",
      role: "reader",
      notify: false,
    })
    expect(shared.action?.preview.title).toBe("Share this file?")
    expect(shared.action?.preview.fields).toContainEqual({
      label: "Share with",
      value: "bob@example.com",
    })
    expect(shared.action?.preview.fields).toContainEqual({
      label: "Google emails them",
      value: "no",
    })
    expect(shared.done?.status.state).toBe("succeeded")

    const permissions = await run("list_permissions", { file_id: file.id })
    const bobId = /- ([^:]+): bob@example.com \(user, reader\)/.exec(permissions.text)?.[1]
    expect(bobId).toBeDefined()
    const changed = await decide("update_permission", {
      file_id: file.id,
      permission_id: bobId,
      role: "writer",
    })
    expect(changed.action?.preview.fields).toContainEqual({ label: "Role now", value: "reader" })
    expect(changed.action?.preview.fields).toContainEqual({ label: "New role", value: "writer" })
    expect(changed.done?.status.state).toBe("succeeded")

    const removed = await decide("remove_permission", { file_id: file.id, permission_id: bobId })
    expect(removed.done?.status.state).toBe("succeeded")
    expect((await run("list_permissions", { file_id: file.id })).text).not.toContain(
      "bob@example.com",
    )

    const owner = await run("list_permissions", { file_id: file.id })
    const ownerId = /- ([^:]+): alice@example.com/.exec(owner.text)?.[1]
    const kept = await decide("remove_permission", { file_id: file.id, permission_id: ownerId })
    const keptStatus = kept.done?.status
    expect(keptStatus?.state).toBe("failed")
    expect(keptStatus?.state === "failed" ? keptStatus.reason : "").toContain(
      "the owner's own permission",
    )
  })

  it("share with anyone with the link and say so in the title", async () => {
    const { decide } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Photos", content: "x" })
    const shared = await decide("share_file", {
      file_id: file.id,
      type: "anyone",
      role: "reader",
      notify: false,
    })
    expect(shared.action?.preview.title).toBe("Make this file open to anyone with the link?")
    expect(shared.action?.preview.fields).toContainEqual({
      label: "Share with",
      value: "anyone with the link",
    })
    expect(shared.done?.status.state).toBe("succeeded")
  })

  it("change a file other people can see and show what changes", async () => {
    const { run, decide, save } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Report", content: "one" })
    fake.driveShare(file.id, { type: "user", role: "reader", emailAddress: "bob@example.com" })
    save("/home/bot/workspace/two.txt", "second")

    const changed = await decide("update_file", { file_id: file.id, path: "two.txt" })
    expect(changed.action?.preview.fields).toContainEqual({
      label: "New content from",
      value: "/home/bot/workspace/two.txt (6 bytes)",
    })
    expect(changed.action?.preview.fields).toContainEqual({
      label: "Who can see it",
      value: "other people (other people can see it)",
    })
    expect(changed.done?.status.state).toBe("succeeded")
    expect((await run("read_file", { file_id: file.id })).text).toContain("second")

    const doc = fake.driveFile("alice@example.com", {
      name: "Plan",
      mimeType: DOCUMENT,
      text: "# Plan",
    })
    const refused = await decide("update_file", { file_id: doc.id, path: "two.txt" })
    const status = refused.done?.status
    expect(status?.state).toBe("failed")
    expect(status?.state === "failed" ? status.reason : "").toContain(
      "Google Drive cannot change the content of this format here",
    )
  })

  it("refuse to move a file whose parents Google Drive did not give", async () => {
    const { decide } = await aliceSetup()
    const odd = fake.driveFile("bob@example.com", {
      name: "Odd",
      content: "x",
      missingParents: true,
    })
    fake.driveShare(odd.id, { type: "user", role: "reader", emailAddress: "alice@example.com" })
    const folder = fake.driveFile("alice@example.com", { name: "Archive", mimeType: FOLDER })
    const refused = await decide("move_file", { file_id: odd.id, folder_id: folder.id })
    const status = refused.done?.status
    expect(status?.state).toBe("failed")
    expect(status?.state === "failed" ? status.reason : "").toContain(
      'Google Drive did not give the folder of "Odd", so it cannot be moved',
    )
  })

  it("move a file to another folder and to a shared drive", async () => {
    const { run, decide } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Notes", content: "x" })
    const folder = fake.driveFile("alice@example.com", { name: "Archive", mimeType: FOLDER })
    const moved = await decide("move_file", { file_id: file.id, folder_id: folder.id })
    expect(moved.action?.preview.fields).toContainEqual({
      label: "Into",
      value: `/My Drive/Archive (${folder.id})`,
    })
    expect(moved.done?.status.state).toBe("succeeded")
    expect((await run("get_file", { file_id: file.id })).text).toContain(
      "- Location: /My Drive/Archive/Notes",
    )

    const drive = fake.driveCreate("alice@example.com", "Team")
    const intoDrive = await decide("move_file", { file_id: file.id, folder_id: drive.id })
    expect(intoDrive.action?.preview.fields).toContainEqual({
      label: "Into",
      value: `Team (${drive.id})`,
    })
    expect(intoDrive.done?.status.state).toBe("succeeded")
    expect((await run("get_file", { file_id: file.id })).text).toContain("- Location: /Team/Notes")
  })

  it("put a file in the trash and take it out again", async () => {
    const { run, decide } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Old", content: "x" })
    const trashed = await decide("trash_file", { file_id: file.id })
    expect(trashed.action?.preview.title).toBe("Move this file to the trash?")
    expect(trashed.done?.status.state).toBe("succeeded")
    expect((await run("get_file", { file_id: file.id })).text).toContain("- In the trash: yes")

    const back = await decide("untrash_file", { file_id: file.id })
    expect(back.action?.preview.title).toBe("Take this file out of the trash?")
    expect(back.done?.status.state).toBe("succeeded")
    expect((await run("get_file", { file_id: file.id })).text).not.toContain("In the trash")
  })

  it("stop when the file changed after the action was shown", async () => {
    const { run, setup } = await aliceSetup()
    const file = fake.driveFile("alice@example.com", { name: "Moving target", content: "x" })
    await ask(setup, call("gdrive", "trash_file", { ...ACCOUNT, file_id: file.id }))
    const action = setup.ledger.list("b1").at(-1)
    expect(action?.status.state).toBe("pending")
    fake.driveRename(file.id, "Renamed behind the action")
    const done = await approve(setup, action?.id ?? "")
    const status = done?.status
    expect(status?.state).toBe("failed")
    expect(status?.state === "failed" ? status.reason : "").toContain(
      "the file changed since it was shown",
    )
    expect((await run("get_file", { file_id: file.id })).text).toContain(
      "- Name: Renamed behind the action",
    )
  })
})

describe("the Google sign-in", () => {
  it("offers Google Drive as one of the things a Google account allows", () => {
    const setup = googleSetup()
    const provider = setup.panel.snapshot().providers.find((entry) => entry.id === "google")
    expect(provider?.services.map((service) => service.connectorId)).toEqual([
      "gmail",
      "gcal",
      "gdrive",
    ])
    expect(provider?.services.find((service) => service.connectorId === "gdrive")?.scopes).toEqual([
      "https://www.googleapis.com/auth/drive",
    ])
  })
})

describe("the Google Drive names", () => {
  it("refuse an empty name before asking Google", async () => {
    const { run, save } = await aliceSetup()
    await expect(run("create_folder", { name: "  " })).rejects.toThrow("the name is empty")
    await expect(run("create_document", { name: "", markdown: "x" })).rejects.toThrow(
      "the name is empty",
    )
    save("/home/bot/workspace/notes.txt", "hello")
    await expect(run("upload_file", { path: "notes.txt", name: " " })).rejects.toThrow(
      "the name is empty",
    )
    const notes = fake.driveFile("alice@example.com", { name: "Notes", content: "x" })
    await expect(run("update_private_file", { file_id: notes.id, name: "  " })).rejects.toThrow(
      "the new name is empty",
    )
    await expect(run("copy_file", { file_id: notes.id, name: "" })).rejects.toThrow(
      "the name is empty",
    )
  })
})

describe("the Google Drive size limits", () => {
  const TINY: DriveLimits = { maxDownloadBytes: 8, maxUploadBytes: 4 }

  it("refuse to save or read a file larger than the download limit", async () => {
    const { run } = await aliceSetup(TINY)
    const big = fake.driveFile("alice@example.com", { name: "Big", content: "0123456789abcdef" })
    await expect(run("save_file", { file_id: big.id, path: "big.txt" })).rejects.toThrow(
      "Big is larger than 8 bytes, so it was not saved",
    )
    const doc = fake.driveFile("alice@example.com", {
      name: "Doc",
      mimeType: DOCUMENT,
      text: "# A document",
    })
    await expect(run("read_file", { file_id: doc.id })).rejects.toThrow(
      "the file is larger than 8 bytes, so nothing was read",
    )
    await expect(
      run("save_file", { file_id: doc.id, path: "doc.md", format: "md" }),
    ).rejects.toThrow("the file is larger than 8 bytes, so nothing was read")
  })

  it("refuse to send a file larger than the upload limit", async () => {
    const { run, save } = await aliceSetup(TINY)
    save("/home/bot/workspace/five.txt", "hello")
    const notes = fake.driveFile("alice@example.com", { name: "Notes", content: "one" })
    await expect(run("upload_file", { path: "five.txt" })).rejects.toThrow(
      "/home/bot/workspace/five.txt is larger than 4 bytes",
    )
    await expect(
      run("update_private_file", { file_id: notes.id, path: "five.txt" }),
    ).rejects.toThrow("/home/bot/workspace/five.txt is larger than 4 bytes")
    expect((await run("read_file", { file_id: notes.id })).text).toContain("one")
  })

  it("refuse markdown larger than 5 MiB before asking Google", async () => {
    const { run } = await aliceSetup()
    await expect(
      run("create_document", { name: "Huge", markdown: "x".repeat(5 * 1024 * 1024 + 1) }),
    ).rejects.toThrow("the markdown is larger than 5 MiB, so Google Drive was not asked")
  })
})
