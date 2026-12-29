import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { evaluatePluginCompatibility } from "@deepseek-ai/dsh-app-boot"
import type { BotToolExecution } from "@loutres/dsh-bot-core"
import semver from "semver"
import { describe, expect, it } from "vitest"
import { environmentRows, type RowContext, TOOL_EXECUTIONS } from "../../src/vm/host/rows"

interface Manifest {
  readonly name: string
  readonly engines: { readonly dsh: string }
  readonly dependencies: Readonly<Record<string, string>>
}

const require = createRequire(import.meta.url)
const manifestOf = (path: string) => JSON.parse(readFileSync(path, "utf8")) as Manifest
const bundle = manifestOf(require.resolve("../../package.json"))

const settings: RowContext = {
  hostAliasPrefix: "dsh-bot-",
  workspace: "/home/bot/workspace",
  guestNode: "/usr/bin/node",
  helper: "/opt/helper.js",
  helperHash: "a".repeat(64),
  ptcBootstrap: "/opt/ptc/process.js",
  ptcBootstrapHash: "b".repeat(64),
  programImages: "/home/bot/images",
  ptcTimeoutMs: 1_000,
  ptcMaxTimeoutMs: 2_000,
  requestTimeoutMs: 1_000,
  sshConfigDir: "/state/ssh",
}

const packageOf = (row: string) => row.split("/").slice(0, 2).join("/")

const shippedManifest = (name: string) => {
  if (name === bundle.name) return bundle
  return name in bundle.dependencies
    ? manifestOf(require.resolve(`${name}/package.json`))
    : undefined
}

const refusedRows = (toolExecution: BotToolExecution, dshVersion: string) =>
  environmentRows(settings, { id: "1a2b3c4d", name: "Rows", toolExecution }).flatMap((row) => {
    const manifest = shippedManifest(packageOf(row.name))
    if (manifest === undefined) return []
    const issue = evaluatePluginCompatibility(manifest, {}, dshVersion)
    return issue === undefined ? [] : [{ row: row.id, requirements: issue.requirements }]
  })

describe("the VM rows on the DSH versions of engines.dsh", () => {
  const oldest = semver.minVersion(bundle.engines.dsh)?.version ?? ""

  it.each(TOOL_EXECUTIONS)("are all accepted by the oldest DSH for a %s bot", (toolExecution) => {
    expect(refusedRows(toolExecution, oldest)).toEqual([])
  })

  it.each(
    TOOL_EXECUTIONS.flatMap((toolExecution) =>
      ["0.3.99", "0.4.0-rc.1", "0.4.0-rc.2", "0.4.99"].map((version) => ({
        toolExecution,
        version,
      })),
    ),
  )("are all accepted by DSH $version for a $toolExecution bot", ({ toolExecution, version }) => {
    expect(refusedRows(toolExecution, version)).toEqual([])
  })
})
