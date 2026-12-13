import { UNIT_NAME_RE } from "@deepseek-ai/dsh-storage"
import { describe, expect, it } from "vitest"
import { DISCORD_DOMAIN } from "../../src/discord/host/domain"

describe("storage names", () => {
  it("uses names that DSH storage accepts", () => {
    const names = [DISCORD_DOMAIN.name, ...Object.keys(DISCORD_DOMAIN.tables)]
    expect(names.filter((name) => !UNIT_NAME_RE.test(name))).toEqual([])
  })
})
