import { describe, expect, it } from "vitest"
import {
  type DriveVisibilityFields,
  sharedReasonOf,
  visibilityOf,
} from "../../../src/connector-google/host/drive/visibility"

interface Case {
  readonly name: string
  readonly file: DriveVisibilityFields
  readonly expected: "private" | "shared"
}

const CASES: readonly Case[] = [
  {
    name: "treats a file the account owns and nobody else sees as private",
    file: { ownedByMe: true, shared: false },
    expected: "private",
  },
  {
    name: "treats a file with no drive id as private when it is owned and not shared",
    file: { ownedByMe: true, shared: false, driveId: null },
    expected: "private",
  },
  {
    name: "treats a file with an empty drive id as private when it is owned and not shared",
    file: { ownedByMe: true, shared: false, driveId: "" },
    expected: "private",
  },
  {
    name: "treats a file with a link to anyone as shared",
    file: { ownedByMe: true, shared: true },
    expected: "shared",
  },
  {
    name: "treats a file the account does not own as shared",
    file: { ownedByMe: false, shared: false },
    expected: "shared",
  },
  {
    name: "treats a file of a shared drive as shared",
    file: { ownedByMe: true, shared: false, driveId: "0ABCDEF" },
    expected: "shared",
  },
  {
    name: "treats a file with no ownedByMe field as shared",
    file: { shared: false },
    expected: "shared",
  },
  {
    name: "treats a file with no shared field as shared",
    file: { ownedByMe: true },
    expected: "shared",
  },
  {
    name: "treats a file with no fields at all as shared",
    file: {},
    expected: "shared",
  },
  {
    name: "treats an unknown ownedByMe value as shared",
    file: { ownedByMe: "true" as unknown as boolean, shared: false },
    expected: "shared",
  },
  {
    name: "treats an unknown shared value as shared",
    file: { ownedByMe: true, shared: "false" as unknown as boolean },
    expected: "shared",
  },
]

describe("visibilityOf", () => {
  for (const item of CASES) {
    it(item.name, () => {
      expect(visibilityOf(item.file)).toBe(item.expected)
    })
  }
})

describe("sharedReasonOf", () => {
  it("names another account as the reason when this account does not own the file", () => {
    expect(sharedReasonOf({ ownedByMe: false, shared: false })).toBe("another account owns it")
  })

  it("names other people as the reason when the file is shared", () => {
    expect(sharedReasonOf({ ownedByMe: true, shared: true })).toBe("other people can see it")
  })

  it("names the shared drive as the reason", () => {
    expect(sharedReasonOf({ ownedByMe: true, shared: false, driveId: "0AB" })).toBe(
      "it is in a shared drive",
    )
  })

  it("says so when Google Drive did not tell who can see the file", () => {
    expect(sharedReasonOf({})).toBe("Google Drive did not say who can see it")
    expect(sharedReasonOf({ ownedByMe: true })).toBe("Google Drive did not say who can see it")
  })
})
