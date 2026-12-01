import { expect } from "vitest"

export function expectLosslessJson(value: unknown): void {
  expect(JSON.parse(JSON.stringify(value))).toStrictEqual(value)
}
