import { describe, expect, it } from "vitest"
import { AgentResponseError, agentChecks } from "../../src/vm-agent"

describe("the checks of an agent's answers", () => {
  const { either, integer, list, object, text } = agentChecks("test")

  it("name the agent and the place that is wrong", () => {
    const check = object({ rows: list(object({ size: integer(1, 9) }), 2) })
    expect(() => check({ rows: [{ size: 1 }, { size: 10 }] }, "status")).toThrow(
      new AgentResponseError("test", "status.rows[1].size", "is not from 1 to 9"),
    )
    expect(() => check([], "status")).toThrow(
      "the test agent answered something unexpected: status is not an object",
    )
  })

  it("try the second shape only when the first does not match", () => {
    const check = either(integer(0, 9), text(3))
    expect(check(4, "value")).toBe(4)
    expect(check("abc", "value")).toBe("abc")
    expect(() => check("abcd", "value")).toThrow(AgentResponseError)
  })
})
