import { readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, it } from "vitest"
import { createQueueJobChecker } from "./support/queue-jobs"

const root = fileURLToPath(new URL("..", import.meta.url))
const core = join(root, "packages", "dsh-bot-core", "src")
const fixtures = join(root, "test", "fixtures", "structure", "queue-jobs")

const checker = createQueueJobChecker(root, [
  join(root, "tsconfig.json"),
  join(fixtures, "tsconfig.json"),
])
const queueJobProblems = (file: string) => checker.problems(file)

afterAll(() => checker.close())

const sources = (directory: string) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()

describe("write queue jobs (rule 100)", () => {
  it("only write to storage in bot-core", () => {
    expect(
      sources(core).flatMap((file) =>
        queueJobProblems(file).map((problem) => `${file.slice(core.length + 1)}:${problem}`),
      ),
    ).toEqual([])
    expect(checker.jobs()).toBeGreaterThanOrEqual(120)
  }, 120_000)

  it("accept jobs that decide and write, also through helpers of the same file", () => {
    expect(queueJobProblems(join(fixtures, "good.ts"))).toEqual([])
  })

  it("report jobs that wait on anything but a write", () => {
    expect(queueJobProblems(join(fixtures, "bad.ts"))).toEqual([
      "24: waits on deps.service.rename(id)",
      "28: pass the queue an inline job",
      "30: waits on fetch(id)",
      "34: waits on Promise.all; write one record after another",
      "37: waits on deps.later()",
      '48: waits on deps.grants.put(id, "x")',
      "49: waits on deps.vault.write(id, {})",
      "56: waits on deps.service.rename(id)",
      "43: waits on deps.service.rename(id)",
    ])
  })
})
