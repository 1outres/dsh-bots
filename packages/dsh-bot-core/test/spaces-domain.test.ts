import { describe, expect, it } from "vitest"
import { SPACES_DOMAIN, spaceRecordSchema } from "../src/host/spaces/domain"

const v1Record = {
  botId: "b1",
  slug: "demo",
  title: "Demo",
  description: "",
  pinned: false,
  visibility: "owner",
  visitorWrites: false,
  source: { kind: "snapshot", revision: 2 },
  createdAt: 1,
  updatedAt: 2,
}

describe("the Spaces storage schema", () => {
  it("is version 2 and still reads a version 1 record", () => {
    expect(SPACES_DOMAIN.version).toBe(2)
    expect(SPACES_DOMAIN.compatibleVersions).toEqual([1])
    expect(spaceRecordSchema.safeParse(v1Record).success).toBe(true)
    expect(
      spaceRecordSchema.safeParse({
        ...v1Record,
        source: { kind: "environment-http", port: 3000 },
      }).success,
    ).toBe(true)
  })

  it("refuses a source that is not a Space source", () => {
    for (const source of [
      { kind: "snapshot", revision: 0 },
      { kind: "snapshot", revision: 1.5 },
      { kind: "environment-http", port: 0 },
      { kind: "environment-http", port: 65_536 },
      { kind: "environment-http" },
      { kind: "other", port: 3000 },
    ]) {
      expect(spaceRecordSchema.safeParse({ ...v1Record, source }).success).toBe(false)
    }
  })
})
