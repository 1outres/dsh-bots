import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"

const directory = fileURLToPath(new URL("../../android-helper/", import.meta.url))
const PURE = [
  "Clip",
  "ClipboardStore",
  "Clips",
  "Connection",
  "EditPlan",
  "Failure",
  "Field",
  "Focus",
  "Held",
  "Json",
  "KeySender",
  "KeyTarget",
  "Lender",
  "Link",
  "Methods",
  "Pace",
  "PastePlan",
  "Quiet",
  "Reply",
  "Request",
  "Row",
  "Size",
  "Still",
  "Target",
  "Typed",
  "Typist",
]

it("the helper's logic passes its tests on a plain Java", () => {
  const classes = mkdtempSync(join(tmpdir(), "dsh-android-helper-test-"))
  try {
    const sources = PURE.map((name) => join(directory, "src/dsh/helper", `${name}.java`))
    const tests = readdirSync(join(directory, "test/dsh/helper")).map((name) =>
      join(directory, "test/dsh/helper", name),
    )
    const compile = ["-encoding", "UTF-8", "-Xlint:all", "-Werror", "-d", classes]
    execFileSync("javac", [...compile, ...sources, ...tests])
    const said = execFileSync("java", ["-cp", classes, "dsh.helper.LogicTest"], {
      encoding: "utf8",
    })
    expect(said).toMatch(/^\d+ passed\n$/)
  } finally {
    rmSync(classes, { recursive: true, force: true })
  }
}, 60_000)
