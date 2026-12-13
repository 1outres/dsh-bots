import { UNIT_NAME_RE } from "@deepseek-ai/dsh-storage"
import { describe, expect, it } from "vitest"
import { MATRIX_DOMAIN } from "../../src/matrix/host/records/domain"

describe("storage names", () => {
  it("uses names that DSH storage accepts", () => {
    const names = [MATRIX_DOMAIN.name, ...Object.keys(MATRIX_DOMAIN.tables)]
    expect(names.filter((name) => !UNIT_NAME_RE.test(name))).toEqual([])
  })
})
