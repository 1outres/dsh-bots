import type {
  ConnectorSettingValues,
  PicksSettingField,
  ResolvedEntry,
  SettingPicks,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { planConnectorChanges } from "../src/host/settings/areas/connector-changes"
import { fieldEntry } from "../src/host/settings/areas/connector-entries"

const field: PicksSettingField = {
  key: "rooms",
  kind: "picks",
  label: { en: "Rooms" },
  agent: { note: "The owner picks the rooms.", change: "never" },
  levels: [
    { value: "some", label: { en: "Mentions", ja: "メンション" } },
    { value: "all", label: { en: "Everything", ja: "すべて" } },
  ],
  idPattern: "!.+",
  maxPicks: 10,
  texts: {
    all: { en: "Every room", ja: "すべてのルーム" },
    picked: { en: "Picked rooms" },
    add: { en: "Add" },
    search: { en: "Search" },
    none: { en: "No room is picked." },
    missing: { en: "Not in this room." },
  },
  default: { mode: "all", level: "some", picks: [] },
}

const itemWith = (settings: ConnectorSettingValues) =>
  ({
    values: { accounts: [], settings, permissions: {} },
    details: { settings: [field], tools: [] },
    switch: { on: true, overridden: false },
  }) as unknown as ResolvedEntry

const picked = (...picks: SettingPicks["picks"]): SettingPicks => ({
  mode: "picked",
  level: "some",
  picks,
})

describe("a picks setting of a connector", () => {
  it("shows a bot what its owner picked, and takes no value", () => {
    const entry = fieldEntry(
      field,
      itemWith({
        rooms: picked({ id: "!a", level: "all", name: "Team" }, { id: "!b", level: "some" }),
      }),
    )
    expect(entry.value).toEqual({
      raw: ["!a", "!b"],
      shown: { en: "Team (Everything), !b (Mentions)", ja: "Team（すべて）、!b（メンション）" },
    })
    expect(entry.accepts).toBeUndefined()
    expect(entry.change).toBe("never")
  })

  it("tells every room from no room", () => {
    expect(fieldEntry(field, itemWith({})).value).toEqual({
      raw: "all",
      shown: { en: "Every room (Mentions)", ja: "すべてのルーム（メンション）" },
    })
    expect(fieldEntry(field, itemWith({ rooms: picked() })).value).toEqual({
      raw: [],
      shown: { en: "No room is picked.", ja: "No room is picked." },
    })
  })

  it("refuses a change", () => {
    expect(() =>
      planConnectorChanges("chat", itemWith({}), [{ key: "rooms", value: "all" }]),
    ).toThrow("cannot be changed here")
  })
})
