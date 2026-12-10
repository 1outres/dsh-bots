import { describe, expect, it } from "vitest"
import {
  SPACE_LIMITS_TEXT,
  SPACE_TOOL_DESCRIPTIONS,
  SPACES_SECTION,
} from "../src/host/spaces/texts"
import { SPACE_LIMITS } from "../src/shared/spaces"

const MIB = 1024 * 1024

describe("the Space texts", () => {
  it("state every limit from SPACE_LIMITS", () => {
    expect(SPACE_LIMITS_TEXT).toContain(`${SPACE_LIMITS.fileBytes / MIB} MiB`)
    expect(SPACE_LIMITS_TEXT).toContain(`${SPACE_LIMITS.revisionBytes / MIB} MiB`)
    expect(SPACE_LIMITS_TEXT).toContain(`${SPACE_LIMITS.filesPerRevision} files`)
    expect(SPACE_LIMITS_TEXT).toContain("1 GiB")
    expect(SPACE_LIMITS_TEXT).toContain(`${SPACE_LIMITS.spacesPerBot} Spaces`)
    expect(SPACE_LIMITS_TEXT).toContain("more files")
  })

  it("say that the page may load things from outside and read its own files", () => {
    expect(SPACES_SECTION).toContain("external scripts")
    expect(SPACES_SECTION).toContain("fetch its own files")
    expect(SPACES_SECTION).not.toContain("cannot load anything from outside")
  })

  it("put the limits in the prompt and in the create and publish tools", () => {
    for (const text of [
      SPACES_SECTION,
      SPACE_TOOL_DESCRIPTIONS.space_create,
      SPACE_TOOL_DESCRIPTIONS.space_publish,
    ]) {
      expect(text).toContain(SPACE_LIMITS_TEXT)
    }
  })

  it("says a served page keeps _dsh/ and that space_serve needs a reason", () => {
    expect(SPACES_SECTION).toContain("`_dsh/` (KV, space.send, space.on)")
    expect(SPACES_SECTION).not.toContain("is not available")
    expect(SPACE_TOOL_DESCRIPTIONS.space_serve).toContain("_dsh/")
    expect(SPACE_TOOL_DESCRIPTIONS.space_serve).toContain("reason")
  })

  it("says that space_list reports sizes and the storage the bot keeps", () => {
    expect(SPACE_TOOL_DESCRIPTIONS.space_list).toContain("bytes")
    expect(SPACE_TOOL_DESCRIPTIONS.space_list).toContain("1 GiB")
    expect(SPACE_TOOL_DESCRIPTIONS.space_list).toContain(`${SPACE_LIMITS.revisionsKept} revisions`)
  })
})
