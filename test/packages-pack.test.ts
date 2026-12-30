import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { readAndroidSources } from "@loutres/dsh-bots/connector-android"
import { readBrowserInstallation } from "@loutres/dsh-bots/connector-browser"
import { readVmSources } from "@loutres/dsh-bots/connector-desktop"
import { afterAll, describe, expect, it } from "vitest"
import { ROWS_DIRECTORY } from "../scripts/package-kinds.mjs"
import { ROW_RESOURCES_DIRECTORY } from "../scripts/rows-manifest.mjs"
import { unpack, unpackedPaths } from "./support/pack"
import { readManifest } from "./support/packages"

const root = fileURLToPath(new URL("..", import.meta.url))
const packageDirectories = readdirSync(join(root, "packages")).sort()
const packages = (name: string) => join(root, "packages", name)

describe.each(packageDirectories)("%s's tarball", (directoryName) => {
  it("has every tracked file its files field names", () => {
    const directory = packages(directoryName)
    expect(unpackedPaths(directory, readManifest(directory))).toEqual([])
  })
})

describe("the files a row reads from the package at run time", () => {
  const destination = mkdtempSync(join(tmpdir(), "dsh-bots-pack-"))
  afterAll(() => rmSync(destination, { recursive: true, force: true }))
  const unpacked = () => unpack(packages(ROWS_DIRECTORY), destination)

  it("are in the tarball for the android, browser and desktop connectors", async () => {
    const rows = join(unpacked(), ROW_RESOURCES_DIRECTORY)
    const browserVm = new URL("connector-browser/vm/", pathToFileURL(`${rows}/`))
    expect(await readBrowserInstallation(browserVm)).toEqual(await readBrowserInstallation())
    expect(await readAndroidSources(join(rows, "connector-android", "vm"))).toEqual(
      await readAndroidSources(),
    )
    expect(await readVmSources(join(rows, "connector-desktop", "vm"))).toEqual(
      await readVmSources(),
    )
  })
})
