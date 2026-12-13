import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { parse } from "yaml"
import { createPlugin, titleOf, withRowExports } from "../scripts/new-plugin.mjs"
import { ROWS_DIRECTORY } from "../scripts/package-kinds.mjs"
import {
  displayResourceProblems,
  displayTextProblems,
  readManifest,
  rowResourceDirectory,
  rowsManifestProblems,
} from "./support/packages"
import { injectProblems } from "./support/plugin-entry"

const repository = fileURLToPath(new URL("..", import.meta.url))

describe("titleOf", () => {
  it("writes a sentence-case title", () => {
    expect(titleOf("mode-memory")).toBe("Mode memory")
    expect(titleOf("notify")).toBe("Notify")
  })
})

describe("withRowExports", () => {
  it("puts the row's exports in name order, before ./package.json", () => {
    const exports = {
      ".": "./lib/ui/index.js",
      "./icon": "./icon.svg",
      "./b": "./lib/b/index.js",
      "./b/icon": "./rows/b/icon.svg",
      "./package.json": "./package.json",
    }
    expect(Object.keys(withRowExports(exports, "a"))).toEqual([
      ".",
      "./icon",
      "./a",
      "./a/icon",
      "./a/locale/*.json",
      "./b",
      "./b/icon",
      "./package.json",
    ])
    expect(Object.keys(withRowExports(exports, "c")).slice(-4)).toEqual([
      "./c",
      "./c/icon",
      "./c/locale/*.json",
      "./package.json",
    ])
  })
})

describe("createPlugin", () => {
  let root: string
  const rows = () => join(root, "packages", ROWS_DIRECTORY)

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "new-plugin-"))
    for (const path of ["package.json", "cordis.patch.yml", "src"]) {
      cpSync(join(repository, "packages", ROWS_DIRECTORY, path), join(rows(), path), {
        recursive: true,
      })
    }
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it("adds a row that follows the repository conventions", async () => {
    const created = await createPlugin(root, "my-thing")

    expect(created).toEqual({ rowId: "bot-my-thing", rowName: "@loutres/dsh-bots/my-thing" })
    expect(rowsManifestProblems(root)).toEqual([])
    expect(displayResourceProblems(rowResourceDirectory(root, "my-thing"))).toEqual([])
    expect(injectProblems(join(rows(), "src", "my-thing"))).toEqual([])
  })

  it("leaves placeholder text that the repository test rejects", async () => {
    await createPlugin(root, "my-thing")

    expect(displayTextProblems(rowResourceDirectory(root, "my-thing"))).not.toEqual([])
  })

  it("adds the row to the package's patch, last", async () => {
    const patchPath = join(rows(), "cordis.patch.yml")
    const before = readFileSync(patchPath, "utf8")
    await createPlugin(root, "my-thing")
    const after = readFileSync(patchPath, "utf8")

    expect(after).toBe(
      `${before}    - id: bot-my-thing\n      name: "@loutres/dsh-bots/my-thing"\n`,
    )
    expect(parse(after)).toEqual([
      {
        insert: [
          ...parse(before)[0].insert,
          { id: "bot-my-thing", name: "@loutres/dsh-bots/my-thing" },
        ],
      },
    ])
    expect(readManifest(rows()).exports?.["./my-thing"]).toBe("./lib/my-thing/index.js")
  })

  it("refuses a patch without exactly one insert operation", async () => {
    writeFileSync(join(rows(), "cordis.patch.yml"), "- remove: bot-old\n")

    await expect(createPlugin(root, "my-thing")).rejects.toThrow("0 insert operations")
    expect(existsSync(join(rows(), "src", "my-thing"))).toBe(false)
  })

  it("refuses a row the patch already inserts", async () => {
    writeFileSync(
      join(rows(), "cordis.patch.yml"),
      '- insert:\n    - id: bot-my-thing\n      name: "@loutres/dsh-bots/my-thing"\n',
    )

    await expect(createPlugin(root, "my-thing")).rejects.toThrow("already inserts bot-my-thing")
  })

  it("refuses a row that exists, the UI row and the mail library", async () => {
    await expect(createPlugin(root, "discord")).rejects.toThrow("already exists")
    await expect(createPlugin(root, "ui")).rejects.toThrow("reserved")
    await expect(createPlugin(root, "mail")).rejects.toThrow("reserved")
  })

  it("refuses a name that is not kebab-case", async () => {
    await expect(createPlugin(root, "My_Thing")).rejects.toThrow("kebab-case")
  })
})
