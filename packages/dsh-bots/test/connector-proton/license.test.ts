import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const root = fileURLToPath(new URL("../..", import.meta.url))
const read = (path: string) => readFileSync(join(root, path), "utf8")

describe("the licenses the package ships", () => {
  it("declares MIT for its own code and GPL-3.0-or-later for the vendored proto", () => {
    const manifest = JSON.parse(read("package.json")) as { license: string; files: string[] }
    expect(manifest.license).toBe("MIT AND GPL-3.0-or-later")
    expect(manifest.files).toContain("rows")
  })

  it("ships the full GPL text and the source of the proto next to it", () => {
    expect(read("rows/connector-proton/proto/COPYING")).toMatch(
      /^\s*GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007/,
    )
    const notice = read("rows/connector-proton/proto/README.md")
    expect(notice).toContain(
      "https://github.com/ProtonMail/proton-bridge/blob/v3.27.2/internal/frontend/grpc/bridge.proto",
    )
    expect(notice).toContain("GPL-3.0-or-later")
    expect(read("rows/connector-proton/proto/bridge.proto")).toContain("GNU General Public License")
  })

  it("says in LICENSE which files are under the GPL", () => {
    expect(read("LICENSE")).toContain("rows/connector-proton/proto/bridge.proto")
    expect(read("LICENSE")).toContain("rows/connector-proton/proto/COPYING")
  })
})
