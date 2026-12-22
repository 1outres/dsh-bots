import { describe, expect, it } from "vitest"
import { createIdempotency } from "../src/host/idempotency"

function setup(maxEntries = 3, ttlMs = 1000) {
  let now = 0
  const ledger = createIdempotency({
    now: () => now,
    rules: { ttlMs, maxEntries },
  })
  return {
    ledger,
    advance: (ms: number) => {
      now += ms
    },
  }
}

describe("request id memory", () => {
  const remember = () => true

  it("runs one request once and gives every retry the first answer", async () => {
    const { ledger } = setup()
    const calls: string[] = []
    const work = async () => {
      calls.push("work")
      return "first"
    }
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe("first")
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe("first")
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe("first")
    expect(calls).toEqual(["work"])
  })

  it("shares one run between two calls that arrive together", async () => {
    const { ledger } = setup()
    let calls = 0
    let open: (value: string) => void = () => {}
    const work = () => {
      calls += 1
      return new Promise<string>((resolve) => {
        open = resolve
      })
    }
    const first = ledger.run("bot-a", "r1", work, remember)
    const second = ledger.run("bot-a", "r1", work, remember)
    open("done")
    expect(await Promise.all([first, second])).toEqual(["done", "done"])
    expect(calls).toBe(1)
  })

  it("keeps the same ids of different bots apart", async () => {
    const { ledger } = setup()
    let calls = 0
    const work = async () => {
      calls += 1
      return calls
    }
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe(1)
    expect(await ledger.run("bot-b", "r1", work, remember)).toBe(2)
  })

  it("forgets an id after its ten minute life", async () => {
    const { ledger, advance } = setup()
    let calls = 0
    const work = async () => {
      calls += 1
      return calls
    }
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe(1)
    advance(999)
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe(1)
    advance(1)
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe(2)
  })

  it("drops the oldest id of a bot once its list is full", async () => {
    const { ledger } = setup(2)
    let calls = 0
    const work = async () => {
      calls += 1
      return calls
    }
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe(1)
    expect(await ledger.run("bot-a", "r2", work, remember)).toBe(2)
    expect(await ledger.run("bot-a", "r3", work, remember)).toBe(3)
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe(4)
    expect(await ledger.run("bot-a", "r2", work, remember)).toBe(5)
  })

  it("lets a request that threw be tried again", async () => {
    const { ledger } = setup()
    let calls = 0
    const work = async () => {
      calls += 1
      if (calls === 1) throw new Error("the host could not run it")
      return "done"
    }
    await expect(ledger.run("bot-a", "r1", work, remember)).rejects.toThrow("could not run")
    expect(await ledger.run("bot-a", "r1", work, remember)).toBe("done")
  })

  it("forgets a refusal so the same id can be tried again after the cause is fixed", async () => {
    const { ledger } = setup()
    let calls = 0
    const work = async () => {
      calls += 1
      return calls === 1 ? { accepted: false } : { accepted: true }
    }
    const accepted = (result: { readonly accepted: boolean }) => result.accepted
    expect(await ledger.run("bot-a", "r1", work, accepted)).toEqual({ accepted: false })
    expect(await ledger.run("bot-a", "r1", work, accepted)).toEqual({ accepted: true })
    expect(await ledger.run("bot-a", "r1", work, accepted)).toEqual({ accepted: true })
    expect(calls).toBe(2)
  })

  it("still shares one run while a refused request is in flight", async () => {
    const { ledger } = setup()
    let calls = 0
    let open: (value: { accepted: boolean }) => void = () => {}
    const work = () => {
      calls += 1
      return new Promise<{ accepted: boolean }>((resolve) => {
        open = resolve
      })
    }
    const first = ledger.run("bot-a", "r1", work, (result) => result.accepted)
    const second = ledger.run("bot-a", "r1", work, (result) => result.accepted)
    open({ accepted: false })
    expect(await Promise.all([first, second])).toEqual([{ accepted: false }, { accepted: false }])
    expect(calls).toBe(1)
    const third = ledger.run("bot-a", "r1", work, (result) => result.accepted)
    open({ accepted: true })
    expect(await third).toEqual({ accepted: true })
    expect(calls).toBe(2)
  })
})
