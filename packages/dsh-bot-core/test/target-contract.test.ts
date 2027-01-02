import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { CONTRACT_VERSION } from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { checkTargetContract, TARGET_CONTRACT_RANGE } from "../src/target-contract"

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>
}

const root = fileURLToPath(new URL("../../..", import.meta.url))
const manifest = (directory: string) =>
  JSON.parse(readFileSync(join(root, "packages", directory, "package.json"), "utf8")) as Manifest

const platformPackages = ["@loutres/dsh-connectors", "@loutres/dsh-connectors-default"] as const

describe("the connector platform contract", () => {
  it("requires ^0.4.0", () => {
    expect(TARGET_CONTRACT_RANGE).toBe("^0.4.0")
  })

  it("accepts a hub on the contract version and a newer patch", () => {
    expect(() => checkTargetContract({ contract: "0.4.0" })).not.toThrow()
    expect(() => checkTargetContract({ contract: "0.4.1" })).not.toThrow()
  })

  it.each(["0.3.0", "0.5.0", "1.0.0", "not a version"])(
    "refuses a hub on contract %s with the reason",
    (contract) => {
      expect(() => checkTargetContract({ contract })).toThrow(
        `connector-hub の契約 ${contract} は bot-core が求める ^0.4.0 に合いません`,
      )
    },
  )

  it("accepts the contract of the installed platform", () => {
    expect(() => checkTargetContract({ contract: CONTRACT_VERSION })).not.toThrow()
  })

  it("depends on one range of the platform packages everywhere", () => {
    const ranges = ["dsh-bot-core", "dsh-bots"].flatMap((directory) =>
      platformPackages.map((name) => manifest(directory).dependencies?.[name]),
    )
    expect(new Set(ranges)).toEqual(new Set(["^0.5.0"]))
  })
})
