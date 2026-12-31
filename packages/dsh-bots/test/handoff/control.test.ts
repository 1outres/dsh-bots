import { describe, expect, it } from "vitest"
import { awaitHandoff, type HandoffWording, HumanControl, handoffRequest } from "../../src/handoff"

const WORDING: HandoffWording = {
  thing: "the thing",
  requestTool: "thing_request_handoff",
  operating: { en: "operating" },
  waiting: { en: "waiting" },
  idle: { en: "idle" },
}

describe("a take that did not succeed", () => {
  it("gives control back without telling the bot that a person operated", () => {
    const control = new HumanControl(() => 1, WORDING)
    const viewer = Symbol("v")
    control.take("b1", viewer)
    control.abandon("b1", Symbol("other"))
    expect(control.view("b1").controller).toBe("human")
    control.abandon("b1", viewer)
    expect(control.view("b1").controller).toBe("agent")
    expect(control.takeNotices("b1")).toEqual([])
  })

  it("leaves the bot's request open for the next try", async () => {
    const control = new HumanControl(() => 1, WORDING)
    const deps = { control, deadline: () => new AbortController().signal, now: () => 1 }
    const outcome = awaitHandoff(deps, "b1", "log in", 1_000, new AbortController().signal)
    const viewer = Symbol("v")
    control.take("b1", viewer)
    control.abandon("b1", viewer)
    expect(control.status("b1")).toMatchObject({ tone: "warning", request: { reason: "log in" } })
    control.take("b1", viewer)
    control.release("b1", viewer, "handed-back")
    expect(await outcome).toMatchObject({ kind: "returned", how: "handed-back" })
  })
})

describe("a take from another person that does not succeed", () => {
  const setup = () => {
    const control = new HumanControl(() => 1, WORDING)
    const [a, b, c] = [Symbol("a"), Symbol("b"), Symbol("c")]
    control.take("b1", a)
    control.settle("b1", a)
    return { control, a, b, c }
  }

  it("gives control back to that person, not to the bot", () => {
    const { control, a, b } = setup()
    control.take("b1", b)
    control.abandon("b1", b)
    expect(control.holds("b1", a)).toBe(true)
    expect(control.takeNotices("b1")).toEqual([])
    control.release("b1", a, "handed-back")
    expect(control.takeNotices("b1")).toEqual(["control-returned"])
  })

  it("goes past a viewer who never came to operate", () => {
    const { control, a, b, c } = setup()
    control.take("b1", b)
    control.take("b1", c)
    control.abandon("b1", c)
    expect(control.holds("b1", a)).toBe(true)
  })

  it("counts as handing back when the person who operated takes it back in vain", () => {
    const { control, a, b } = setup()
    control.take("b1", b)
    control.take("b1", a)
    control.abandon("b1", a)
    expect(control.view("b1").controller).toBe("agent")
    expect(control.takeNotices("b1")).toEqual(["control-returned"])
  })

  it("tells the bot that a person operated when that person is gone", async () => {
    const { control, a, b } = setup()
    const deps = { control, deadline: () => new AbortController().signal, now: () => 1 }
    const outcome = awaitHandoff(deps, "b1", "log in", 1_000, new AbortController().signal)
    control.take("b1", b)
    control.leave("b1", a)
    control.abandon("b1", b)
    expect(control.view("b1").controller).toBe("agent")
    expect(control.takeNotices("b1")).toEqual(["control-returned"])
    expect(await outcome).toMatchObject({ kind: "returned", how: "viewer-left" })
  })
})

describe("a request", () => {
  it("has a reason and waits 1 to 30 minutes", () => {
    expect(handoffRequest({ reason: " log in " })).toEqual({ reason: "log in", waitMs: 600_000 })
    expect(handoffRequest({ reason: "x", wait_minutes: 30 }).waitMs).toBe(1_800_000)
    for (const wrong of [
      { reason: " " },
      { reason: "x".repeat(501) },
      { reason: "x", wait_minutes: 0 },
      { reason: "x", wait_minutes: 31 },
      { reason: "x", wait_minutes: 1.5 },
    ]) {
      expect(() => handoffRequest(wrong)).toThrow()
    }
  })
})
