import { describe, expect, it } from "vitest"
import { snapshotOfAction } from "../../../src/connector-google/host/drive/tools/snapshot"
import { json } from "../../../src/mail/index"

const FILE = {
  id: "f1",
  name: "Notes",
  mimeType: "text/plain",
  owner: "alice@example.com",
  visibility: "private",
  version: "3",
  path: "/My Drive/Notes",
  size: 12,
}

const PERMISSION = {
  id: "p1",
  type: "user",
  role: "owner",
  who: "alice@example.com",
}

const VALID = { file: FILE, permissions: [PERMISSION] }

describe("snapshotOfAction", () => {
  it("gives back the whole snapshot it checked", () => {
    expect(snapshotOfAction(json(VALID))).toEqual(VALID)
  })

  it("keeps the content and the folder of an action that changes a file", () => {
    const snapshot = {
      ...VALID,
      content: { path: "/home/bot/workspace/new.txt", size: 6 },
      folder: { id: "f2", name: "Archive", path: "/My Drive/Archive" },
    }
    expect(snapshotOfAction(json(snapshot))).toEqual(snapshot)
  })

  it("keeps the reason of a file other people can see", () => {
    const snapshot = {
      ...VALID,
      file: { ...FILE, visibility: "shared", reason: "other people can see it" },
    }
    expect(snapshotOfAction(json(snapshot))).toEqual(snapshot)
  })

  const broken: readonly [string, unknown, string][] = [
    ["no snapshot at all", undefined, "the action has no snapshot of its file"],
    ["no file", { permissions: [] }, "the action has no snapshot of its file"],
    ["no id", { file: { ...FILE, id: undefined }, permissions: [] }, "no id"],
    ["an empty name", { file: { ...FILE, name: "" }, permissions: [] }, "no name"],
    ["no type", { file: { ...FILE, mimeType: 7 }, permissions: [] }, "no type"],
    ["no owner", { file: { ...FILE, owner: undefined }, permissions: [] }, "no owner"],
    [
      "an unknown visibility",
      { file: { ...FILE, visibility: "maybe" }, permissions: [] },
      "no visibility",
    ],
    ["no version", { file: { ...FILE, version: undefined }, permissions: [] }, "no version"],
    ["no place", { file: { ...FILE, path: undefined }, permissions: [] }, "no place"],
    ["a size that is not a number", { file: { ...FILE, size: "12" }, permissions: [] }, "no size"],
    ["permissions that are not a list", { file: FILE, permissions: "none" }, "no permissions"],
    [
      "a permission without an id",
      { file: FILE, permissions: [{ ...PERMISSION, id: undefined }] },
      "permission",
    ],
    [
      "a permission without who",
      { file: FILE, permissions: [{ ...PERMISSION, who: "" }] },
      "permission",
    ],
    [
      "a source file without a size",
      { ...VALID, content: { path: "/home/bot/workspace/new.txt" } },
      "no size of the source file",
    ],
    ["a folder without a place", { ...VALID, folder: { id: "f2", name: "Archive" } }, "no place"],
  ]

  for (const [name, snapshot, message] of broken) {
    it(`refuses ${name}`, () => {
      expect(() => snapshotOfAction(snapshot === undefined ? undefined : json(snapshot))).toThrow(
        message,
      )
    })
  }
})
