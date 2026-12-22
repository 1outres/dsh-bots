import { describe, expect, it } from "vitest"
import {
  createProgramImageCopies,
  DEFAULT_PROGRAM_IMAGES_DIR,
  guestPathOf,
} from "../../src/vm/host/program-images"

const DIR = "/home/bot/.cache/dsh-bots/program-images"
const HOST_A = "/host/attachments/sha256-aaa.png"
const HOST_B = "/host/attachments/sha256-bbb.jpg"
const REF_A = { attachmentId: "sha256:aaa", mediaType: "image/png" }
const REF_B = { attachmentId: "sha256:bbb", mediaType: "image/jpeg" }

describe("the program image state", () => {
  it("names a guest path under the directory from the attachment id and media type", () => {
    expect(DEFAULT_PROGRAM_IMAGES_DIR).toBe(DIR)
    expect(guestPathOf(DIR, REF_A)).toBe(`${DIR}/sha256%3Aaaa.png`)
    expect(guestPathOf(DIR, { attachmentId: "a/b", mediaType: "image/jpeg" })).toBe(
      `${DIR}/a%2Fb.jpg`,
    )
    expect(guestPathOf(DIR, { attachmentId: "x", mediaType: "image/webp" })).toBe(`${DIR}/x.webp`)
    expect(guestPathOf(DIR, { attachmentId: "x", mediaType: "image/gif" })).toBe(`${DIR}/x.gif`)
  })

  it("refuses a media type or attachment id it cannot name", () => {
    expect(() => guestPathOf(DIR, { attachmentId: "x", mediaType: "image/bmp" })).toThrow(
      "unsupported image media type",
    )
    expect(() => guestPathOf(DIR, { attachmentId: "", mediaType: "image/png" })).toThrow(
      "has no attachment id",
    )
  })

  it("refuses a directory that is not a canonical absolute guest path", () => {
    for (const directory of ["", "relative", "/", "/a/../b", "/a/", "/a//b"]) {
      expect(() => createProgramImageCopies(directory), directory).toThrow("canonical")
    }
  })

  it("looks up a copied host path only while a run still uses it", () => {
    const state = createProgramImageCopies(DIR)
    const run = Symbol("run")
    expect(state.lookup(HOST_A)).toBeUndefined()
    state.acquire(run, HOST_A, guestPathOf(DIR, REF_A))
    expect(state.lookup(HOST_A)).toBe(`${DIR}/sha256%3Aaaa.png`)
    expect(state.release(run)).toEqual([`${DIR}/sha256%3Aaaa.png`])
    expect(state.lookup(HOST_A)).toBeUndefined()
  })

  it("keeps a shared image until the last run releases it", () => {
    const state = createProgramImageCopies(DIR)
    const one = Symbol("one")
    const two = Symbol("two")
    const guest = guestPathOf(DIR, REF_A)
    state.acquire(one, HOST_A, guest)
    state.acquire(two, HOST_A, guest)
    expect(state.release(one)).toEqual([])
    expect(state.lookup(HOST_A)).toBe(guest)
    expect(state.lookup(HOST_B)).toBeUndefined()
    expect(state.release(two)).toEqual([guest])
    expect(state.lookup(HOST_A)).toBeUndefined()
  })

  it("releases only the images of the run and counts each image once", () => {
    const state = createProgramImageCopies(DIR)
    const one = Symbol("one")
    const two = Symbol("two")
    state.acquire(one, HOST_A, guestPathOf(DIR, REF_A))
    state.acquire(one, HOST_A, guestPathOf(DIR, REF_A))
    state.acquire(one, HOST_B, guestPathOf(DIR, REF_B))
    state.acquire(two, HOST_A, guestPathOf(DIR, REF_A))
    expect(state.release(one)).toEqual([guestPathOf(DIR, REF_B)])
    expect(state.lookup(HOST_A)).toBe(guestPathOf(DIR, REF_A))
    expect(state.lookup(HOST_B)).toBeUndefined()
    expect(state.release(two)).toEqual([guestPathOf(DIR, REF_A)])
  })

  it("keeps one guest path while another host path still uses it", () => {
    const state = createProgramImageCopies(DIR)
    const one = Symbol("one")
    const two = Symbol("two")
    const guest = guestPathOf(DIR, REF_A)
    state.acquire(one, HOST_A, guest)
    state.acquire(two, HOST_B, guest)
    expect(state.release(one)).toEqual([])
    expect(state.lookup(HOST_A)).toBeUndefined()
    expect(state.lookup(HOST_B)).toBe(guest)
    expect(state.release(two)).toEqual([guest])
  })

  it("refuses another guest path for a host path it already copied", () => {
    const state = createProgramImageCopies(DIR)
    state.acquire(Symbol("one"), HOST_A, guestPathOf(DIR, REF_A))
    expect(() => state.acquire(Symbol("two"), HOST_A, "/other.png")).toThrow("already copied")
  })

  it("forgets every copy on dispose and ignores releases of old runs", () => {
    const state = createProgramImageCopies(DIR)
    const run = Symbol("run")
    state.acquire(run, HOST_A, guestPathOf(DIR, REF_A))
    state.forget()
    expect(state.lookup(HOST_A)).toBeUndefined()
    expect(state.release(run)).toEqual([])
  })
})
