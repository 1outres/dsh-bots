import { describe, expect, it } from "vitest"
import {
  clearTitle,
  createTitleKeeper,
  createTitleState,
  syncTitle,
  type TitlePort,
  titlePrefix,
} from "../src/client/reading/title"

function fakePort(
  title: string,
): TitlePort & { title: string; writes: string[]; dsh(next: string): void } {
  let observers: (() => void)[] = []
  const port = {
    title,
    writes: [] as string[],
    read: () => port.title,
    write(next: string) {
      port.title = next
      port.writes.push(next)
      for (const observer of [...observers]) observer()
    },
    observe(callback: () => void) {
      observers.push(callback)
      return () => {
        observers = observers.filter((item) => item !== callback)
      }
    },
    dsh(next: string) {
      port.title = next
      for (const observer of [...observers]) observer()
    },
  }
  return port
}

describe("the unread title prefix", () => {
  it("writes (3) and (99+) and nothing for zero", () => {
    expect(titlePrefix(0)).toBe("")
    expect(titlePrefix(3)).toBe("(3) ")
    expect(titlePrefix(99)).toBe("(99) ")
    expect(titlePrefix(100)).toBe("(99+) ")
  })

  it("adds the prefix, follows DSH rewrites and removes only its own prefix", () => {
    const port = fakePort("Chat — DSH")
    const keeper = createTitleKeeper(port)
    keeper.setTotal(3)
    expect(port.title).toBe("(3) Chat — DSH")
    expect(port.writes).toEqual(["(3) Chat — DSH"])
    port.dsh("Other — DSH")
    expect(port.title).toBe("(3) Other — DSH")
    expect(port.writes).toEqual(["(3) Chat — DSH", "(3) Other — DSH"])
    keeper.dispose()
    expect(port.title).toBe("Other — DSH")
  })

  it("keeps a session title that itself starts with (3)", () => {
    const port = fakePort("(3) Own — DSH")
    const keeper = createTitleKeeper(port)
    keeper.setTotal(3)
    expect(port.title).toBe("(3) (3) Own — DSH")
    keeper.dispose()
    expect(port.title).toBe("(3) Own — DSH")
  })

  it("does not touch a title DSH owns when disposed", () => {
    const state = createTitleState("Chat — DSH")
    expect(clearTitle(state, "Chat — DSH")).toBeUndefined()
    const applied = syncTitle(state, "Chat — DSH", "(3) ")
    expect(clearTitle(applied.state, "Changed by DSH")).toBeUndefined()
  })
})
