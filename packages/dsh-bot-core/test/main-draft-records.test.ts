import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createDraftRecordStore,
  parseDraftRecords,
  withDraftRecord,
} from "../src/client/main-input/draft-records"

const KEY = "dsh-bots:test-draft-records"

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, text: string) => {
      data.set(key, text)
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("draft records", () => {
  const record = {
    requestId: "00000000-0000-4000-8000-000000000001",
    text: "hello",
    attachments: [
      { key: "a1", name: "note.txt", mediaType: "text/plain", bytes: 3, attachmentId: "stage-1" },
    ],
  }

  it("keeps one record per bot and drops an empty one", () => {
    expect(withDraftRecord({}, "a", record)).toEqual({ a: record })
    expect(withDraftRecord({ a: record, b: record }, "a", undefined)).toEqual({ b: record })
  })

  it("reads the request id and attachments, and refuses a broken shape", () => {
    expect(parseDraftRecords({ a: record })).toEqual({ a: record })
    expect(() => parseDraftRecords([])).toThrow()
    expect(() => parseDraftRecords({ a: { attachments: [] } })).toThrow()
    expect(() => parseDraftRecords({ a: { requestId: "r", attachments: "x" } })).toThrow()
    expect(() =>
      parseDraftRecords({
        a: { requestId: "r", attachments: [{ key: "a", name: "n", mediaType: "", bytes: "1" }] },
      }),
    ).toThrow()
    expect(() =>
      parseDraftRecords({
        a: {
          requestId: "r",
          attachments: [{ key: "a", name: "n", mediaType: "", bytes: 1, attachmentId: 2 }],
        },
      }),
    ).toThrow()
    expect(() =>
      parseDraftRecords({
        a: { requestId: "r", text: 2, attachments: [] },
      }),
    ).toThrow()
  })

  it("reads a record from an older page that has no saved text", () => {
    expect(
      parseDraftRecords({
        a: {
          requestId: "r",
          attachments: [{ key: "a", name: "n", mediaType: "", bytes: 1 }],
        },
      }),
    ).toEqual({
      a: {
        requestId: "r",
        attachments: [{ key: "a", name: "n", mediaType: "", bytes: 1 }],
      },
    })
  })
})

describe("draft record store", () => {
  it("restores a saved record and forgets it once it is cleared", () => {
    const storage = memoryStorage()
    vi.stubGlobal("localStorage", storage)
    const store = createDraftRecordStore(KEY)
    store.save("a", {
      requestId: "r1",
      text: "hello",
      attachments: [{ key: "a1", name: "n", mediaType: "", bytes: 1, attachmentId: "s1" }],
    })
    expect(store.recordOf("a")).toEqual({
      requestId: "r1",
      text: "hello",
      attachments: [{ key: "a1", name: "n", mediaType: "", bytes: 1, attachmentId: "s1" }],
    })
    store.save("a", undefined)
    expect(store.recordOf("a")).toBeUndefined()
    expect(storage.data.get(KEY)).toBe("{}")
  })

  it("restores what an earlier page saved", () => {
    vi.stubGlobal(
      "localStorage",
      memoryStorage({
        [KEY]: JSON.stringify({
          a: {
            requestId: "r1",
            text: "hello",
            attachments: [{ key: "a1", name: "n", mediaType: "", bytes: 1 }],
          },
        }),
      }),
    )
    expect(createDraftRecordStore(KEY).recordOf("a")).toEqual({
      requestId: "r1",
      text: "hello",
      attachments: [{ key: "a1", name: "n", mediaType: "", bytes: 1 }],
    })
  })
})
