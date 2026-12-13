import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const manifest = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8"),
) as { dependencies: Record<string, string> }

describe("the dependencies of the Proton connector", () => {
  it("pins the exact versions of the libraries that check and speak to Bridge", () => {
    expect(manifest.dependencies).toMatchObject({
      openpgp: "6.3.3",
      "@grpc/grpc-js": "1.14.7",
      "@grpc/proto-loader": "0.8.1",
    })
  })
})
