import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { gatewayReservedNames } from "../../../test/support/plugin-entry"
import { REMOTE_ENDPOINTS } from "../src/shared/remote-contract"

const root = fileURLToPath(new URL("../../../", import.meta.url))

function gatewayFile(): string {
  const store = join(root, "node_modules", ".pnpm")
  const directory = readdirSync(store).find((name) =>
    name.startsWith("@deepseek-ai+dsh-api-gateway@"),
  )
  if (directory === undefined) {
    throw new Error("the installed @deepseek-ai/dsh-api-gateway package was not found")
  }
  return join(
    store,
    directory,
    "node_modules",
    "@deepseek-ai",
    "dsh-api-gateway",
    "src",
    "client",
    "index.ts",
  )
}

describe("the Remote contract", () => {
  it("never names a method after a field or method of the Remote namespace service", () => {
    const file = gatewayFile()
    const reserved = gatewayReservedNames(readFileSync(file, "utf8"), file)
    const names = new Set([...reserved.fields, ...reserved.methods])
    const conflicts = REMOTE_ENDPOINTS.filter((endpoint) => names.has(endpoint.method)).map(
      (endpoint) => `${endpoint.namespace}/${endpoint.method}`,
    )
    expect(conflicts).toEqual([])
  })
})
