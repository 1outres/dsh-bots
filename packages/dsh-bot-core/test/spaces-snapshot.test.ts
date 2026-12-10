import { describe, expect, it } from "vitest"
import { contentTypeOf, requestedPath, spacePathProblem } from "../src/host/spaces/paths"
import { planSnapshot, readSnapshotFile } from "../src/host/spaces/snapshot"
import { SPACE_LIMITS } from "../src/shared/spaces"
import { memoryWorkspace, WORKSPACE } from "./support/spaces"

const plan = (fs: ReturnType<typeof memoryWorkspace>) =>
  planSnapshot(fs, WORKSPACE, "demo", new AbortController().signal)

describe("Space paths", () => {
  it("types known extensions and serves every other file as unknown binary data", () => {
    expect(contentTypeOf("index.html")).toBe("text/html; charset=utf-8")
    expect(contentTypeOf("a/b.WOFF2")).toBe("font/woff2")
    expect(contentTypeOf("song.mp3")).toBe("audio/mpeg")
    expect(contentTypeOf("clip.mp4")).toBe("video/mp4")
    expect(contentTypeOf("paper.pdf")).toBe("application/pdf")
    expect(contentTypeOf("model.glb")).toBe("model/gltf-binary")
    expect(contentTypeOf("scene.gltf")).toBe("model/gltf+json; charset=utf-8")
    expect(contentTypeOf("feed.xml")).toBe("application/xml; charset=utf-8")
    expect(contentTypeOf("notes.md")).toBe("text/markdown; charset=utf-8")
    expect(contentTypeOf("data.yaml")).toBe("application/yaml; charset=utf-8")
    expect(contentTypeOf("bundle.zip")).toBe("application/zip")
    expect(contentTypeOf("script.php")).toBe("application/octet-stream")
    expect(contentTypeOf("README")).toBe("application/octet-stream")
  })

  it("refuses hidden, reserved and odd names, and allows every other character", () => {
    expect(spacePathProblem("_dsh/x.js")).toBe("reserved")
    expect(spacePathProblem("a/_dsh/x.js")).toBeUndefined()
    expect(spacePathProblem(".env.json")).toBe("hidden")
    expect(spacePathProblem("a/../b.html")).toBe("hidden")
    expect(spacePathProblem("a/./b.html")).toBe("hidden")
    expect(spacePathProblem("a//b.html")).toBe("segment")
    expect(spacePathProblem("a\\b.html")).toBe("segment")
    expect(spacePathProblem("a/\u0007.html")).toBe("segment")
    expect(spacePathProblem("a b.html")).toBeUndefined()
    expect(spacePathProblem("日本語.html")).toBeUndefined()
    expect(spacePathProblem("100%.html")).toBeUndefined()
    expect(spacePathProblem("x.exe")).toBeUndefined()
  })

  it("maps a request to index.html and refuses traversal", () => {
    expect(requestedPath("")).toBe("index.html")
    expect(requestedPath("docs/")).toBe("docs/index.html")
    expect(requestedPath("%2e%2e/secret.html")).toBeUndefined()
    expect(requestedPath("a/../b.html")).toBeUndefined()
    expect(requestedPath("a/./b.html")).toBeUndefined()
    expect(requestedPath("%E0%A4%A")).toBeUndefined()
    expect(requestedPath("my%20page.html")).toBe("my page.html")
    expect(requestedPath("a%2Fb.html")).toBe("a/b.html")
    expect(requestedPath("100%25.html")).toBe("100%.html")
  })
})

describe("planSnapshot", () => {
  it("plans the Space's files without reading them, skipping hidden ones", async () => {
    const fs = memoryWorkspace()
    fs.write("spaces/demo/index.html", "<p>hi</p>")
    fs.write("spaces/demo/css/site.css", "p{}")
    fs.write("spaces/demo/.draft.html", "x")
    const result = await plan(fs)
    expect(result).toMatchObject({ ok: true, bytes: 12 })
    expect(result.ok && result.files.map((file) => [file.path, file.type, file.bytes])).toEqual([
      ["css/site.css", "text/css; charset=utf-8", 3],
      ["index.html", "text/html; charset=utf-8", 9],
    ])
    expect(result.ok && result.files.every((file) => !("data" in file))).toBe(true)
    if (!result.ok) throw new Error("the plan failed")
    const page = result.files.find((file) => file.path === "index.html")
    if (page === undefined) throw new Error("the plan has no page")
    const read = await readSnapshotFile(fs, page, new AbortController().signal)
    expect(read.ok && new TextDecoder().decode(read.data)).toBe("<p>hi</p>")
  })

  it("serves a file with an extension outside the table as unknown binary data", async () => {
    const fs = memoryWorkspace()
    fs.write("spaces/demo/index.html", "x")
    fs.write("spaces/demo/archive.xyz", "abc")
    const result = await plan(fs)
    expect(result.ok && result.files.map((file) => [file.path, file.type])).toEqual([
      ["archive.xyz", "application/octet-stream"],
      ["index.html", "text/html; charset=utf-8"],
    ])
  })

  it("lists every violation at once", async () => {
    const fs = memoryWorkspace()
    fs.write("spaces/demo/run.sh", "x")
    fs.write("spaces/demo/_dsh/a.js", "x")
    fs.write("spaces/demo/big.png", new Uint8Array(SPACE_LIMITS.fileBytes + 1))
    fs.write("/etc/secret.txt", "s")
    fs.links.set(`${WORKSPACE}/spaces/demo/link.txt`, "/etc/secret.txt")
    const result = await plan(fs)
    expect(result.ok).toBe(false)
    expect(!result.ok && result.violations).toEqual([
      "_dsh uses the reserved name _dsh",
      expect.stringContaining("big.png has 50 MiB"),
      "link.txt is a symbolic link; publish the file itself",
      "there is no spaces/demo/index.html, the page a Space opens with",
    ])
  })

  it("refuses a directory that resolves outside the Space", async () => {
    const fs = memoryWorkspace()
    fs.write("spaces/demo/index.html", "x")
    fs.write("/srv/other/leak.txt", "s")
    fs.links.set(`${WORKSPACE}/spaces/demo/assets`, "/srv/other")
    const result = await plan(fs)
    expect(!result.ok && result.violations).toEqual([
      "assets is a symbolic link; publish the file itself",
    ])
  })

  it("refuses too many files and a missing directory", async () => {
    const fs = memoryWorkspace()
    expect(await plan(fs)).toEqual({
      ok: false,
      violations: ["spaces/demo/ is not a directory in your workspace"],
    })
    fs.write("spaces/demo/index.html", "x")
    for (let index = 0; index < SPACE_LIMITS.filesPerRevision; index += 1) {
      fs.write(`spaces/demo/f${index}.txt`, "x")
    }
    const result = await plan(fs)
    expect(!result.ok && result.violations).toEqual([
      `${SPACE_LIMITS.filesPerRevision + 1} files, more than ${SPACE_LIMITS.filesPerRevision} per revision`,
    ])
  })
})
