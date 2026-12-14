import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { CORE_DIRECTORY, pluginRowNames, ROWS_DIRECTORY } from "../scripts/package-kinds.mjs"
import { channelIdProblems, coreDependencyProblems, packageUnit, rowUnit } from "./support/channels"
import { injectProblems } from "./support/plugin-entry"
import { crossRowImportProblems } from "./support/rows"

const root = fileURLToPath(new URL("..", import.meta.url))
const fixtures = join(root, "test", "fixtures", "structure", "packages")
const rows = pluginRowNames(root)

describe("channel plugins", () => {
  it("depend on bot-core and inject bot when they import it (rule 18)", () => {
    expect(
      rows.flatMap((row) =>
        coreDependencyProblems(rowUnit(root, row)).map((problem) => `${row}: ${problem}`),
      ),
    ).toEqual([])
  })

  it("register only their own channel id (rule 19)", () => {
    expect(
      rows.flatMap((row) =>
        channelIdProblems(rowUnit(root, row)).map((problem) => `${row}: ${problem}`),
      ),
    ).toEqual([])
  })
})

describe("plugin entries", () => {
  it("inject every service their HostServices interface declares", () => {
    const units = [
      [CORE_DIRECTORY, join(root, "packages", CORE_DIRECTORY, "src")],
      ...rows.map((row) => [row, rowUnit(root, row).sourceDirectory]),
    ] as const
    expect(
      units.flatMap(([name, directory]) =>
        injectProblems(directory).map((problem) => `${name}: ${problem}`),
      ),
    ).toEqual([])
  })
})

describe("structure rule checks", () => {
  it("accept a channel plugin that follows rules 18 and 19", () => {
    const unit = packageUnit(join(fixtures, "dsh-bot-good"), "good")
    expect(coreDependencyProblems(unit)).toEqual([])
    expect(channelIdProblems(unit)).toEqual([])
  })

  it("report a channel plugin that breaks rules 18 and 19", () => {
    const unit = packageUnit(join(fixtures, "dsh-bot-bad"), "bad")
    expect(coreDependencyProblems(unit)).toEqual([
      "channel.ts imports @loutres/dsh-bot-core, which dependencies does not list",
      'index.ts inject does not list "bot"',
    ])
    expect(channelIdProblems(unit)).toEqual([
      'channel.ts registers channel "discord"; expected "bad"',
      'channel.ts registers channel "other"; expected "bad"',
    ])
  })

  it("report bot-core listed only as a peer, which DSH does not install (rule 18)", () => {
    expect(coreDependencyProblems(packageUnit(join(fixtures, "dsh-bot-peer"), "peer"))).toEqual([
      "index.ts imports @loutres/dsh-bot-core, which dependencies does not list",
    ])
  })

  it("ignore a package that does not import bot-core", () => {
    expect(coreDependencyProblems(packageUnit(join(fixtures, "dsh-bot-plain"), "plain"))).toEqual(
      [],
    )
  })
})

describe("rows of dsh-bots (rule 15)", () => {
  const rowsDirectory = join(root, "packages", ROWS_DIRECTORY)

  it("import another row only through its index or entries/, and the UI row its client", () => {
    expect(
      crossRowImportProblems(join(rowsDirectory, "src"), join(rowsDirectory, "rows"), [
        join(rowsDirectory, "package.json"),
      ]),
    ).toEqual([])
  })

  it("are checked: a deep import, a row's client outside the UI row, a file outside and another row's resource are found", () => {
    const rows = join(root, "test", "fixtures", "structure", "rows")
    expect(
      crossRowImportProblems(join(rows, "src"), join(rows, "rows"), [join(rows, "package.json")]),
    ).toEqual([
      "a/x.ts imports ../../other.json, which is outside the rows",
      "a/x.ts imports ../b/client, inside the b row; import its index or entries/",
      "a/x.ts imports ../b/inner, inside the b row; import its index or entries/",
      "a/y.ts imports ../../rows/b/data.txt, which is outside the rows",
    ])
  })
})
