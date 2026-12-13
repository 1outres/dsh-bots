import type {
  BotConnectorBotRun,
  BotEnvironmentProcess,
  BotEnvironmentSpawn,
} from "@loutres/dsh-bot-core"
import { VAULT_KIT } from "@loutres/dsh-bot-core"
import { describe, expect, it } from "vitest"
import { BrowserConnections } from "../../src/connector-browser/host/connections"
import { HelperProtocolError } from "../../src/connector-browser/host/helper/protocol"
import { keysTools } from "../../src/connector-browser/host/keys/tools"
import type { McpServer } from "../../src/connector-browser/host/mcp/server"
import type { BrowserAttachment } from "../../src/connector-browser/host/session"
import { passkeySlot } from "../../src/connector-browser/host/vault/passkeys"
import { deadline, fakeEnvironment } from "./support"

const MARK = "fedcba9876543210fedcba9876543210"
const ORIGIN = "https://example.com"
const decoder = new TextDecoder()

type Lines = readonly Record<string, unknown>[]

function fakeHelper(reply: (lines: Lines) => object | undefined) {
  const writes: Uint8Array[] = []
  const copies: Uint8Array[] = []
  const queue: string[] = []
  const lines: Record<string, unknown>[] = []
  let wake: (() => void) | undefined
  let closed = false
  let finish: (value: { exitCode: number | null; signal: string | null }) => void = () => {}
  const done = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
    finish = resolve
  })
  const process: BotEnvironmentProcess = {
    stdin: {
      async write(data) {
        writes.push(data)
        copies.push(data.slice())
        lines.push(JSON.parse(decoder.decode(data)) as Record<string, unknown>)
        const answer = reply(lines)
        if (answer !== undefined) {
          queue.push(`${JSON.stringify(answer)}\n`)
          wake?.()
        }
      },
      async end() {},
    },
    stdout: {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const next = queue.shift()
          if (next !== undefined) {
            yield new TextEncoder().encode(next)
            continue
          }
          if (closed) return
          await new Promise<void>((resolve) => {
            wake = resolve
          })
        }
      },
    },
    stderr: () => "",
    done,
    terminate() {
      closed = true
      wake?.()
      finish({ exitCode: null, signal: "SIGTERM" })
    },
  }
  return {
    process,
    writes,
    copies,
    sent: () => copies.map((copy) => JSON.parse(decoder.decode(copy)) as Record<string, unknown>),
    isClosed: () => closed,
  }
}

function mcp() {
  const calls: { name: string; args: Record<string, unknown> }[] = []
  const server = {
    async callTool(name: string, args: Record<string, unknown>) {
      calls.push({ name, args })
      return { content: [{ type: "text", text: '### Result\n"marked"' }], isError: false }
    },
  } as unknown as McpServer
  return { server, calls }
}

function setup(helper: ReturnType<typeof fakeHelper>) {
  const spawned: BotEnvironmentSpawn[] = []
  const machine = fakeEnvironment(
    () => ({}),
    (spec) => {
      spawned.push(spec)
      return helper.process
    },
  )
  const server = mcp()
  const attachment: BrowserAttachment = {
    mcp: server.server,
    passkeys: passkeySlot({
      environment: machine.environment,
      signal: new AbortController().signal,
      kit: VAULT_KIT,
      deadline,
    }),
  }
  const run: BotConnectorBotRun<BrowserAttachment> = {
    subject: { kind: "bot", id: "b1", name: "Bot" },
    settings: {},
    files: machine.environment,
    environment: machine.environment,
    signal: new AbortController().signal,
    trigger: { kind: "call" },
    attachment,
  }
  const tools = keysTools({
    connections: new BrowserConnections(),
    mark: () => MARK,
    deadline,
  })
  const tool = (name: string) => {
    const found = tools.find((entry) => entry.name === name)
    if (found === undefined) throw new Error(`no ${name}`)
    return found as unknown as {
      preview(args: object, snapshot: undefined): object
      execute(args: object, run: BotConnectorBotRun<BrowserAttachment>): Promise<{ text?: string }>
    }
  }
  return { run, spawned, calls: server.calls, tool, tools }
}

const answers = (reply?: object) => (lines: Lines) => {
  if (lines.length === 1) return { located: { origin: ORIGIN } }
  if (lines.at(-1)?.finish === true) {
    return reply ?? { done: { count: lines.filter((line) => line.press !== undefined).length } }
  }
  return undefined
}

describe("browser_press_keys", () => {
  it("is allowed by default, runs alone on the page and shows what it presses", () => {
    const { tool, tools } = setup(fakeHelper(answers()))
    expect(
      tools.map((entry) => [entry.name, entry.permission, entry.readOnly, entry.exclusive]),
    ).toEqual([
      ["press_keys", "allow", undefined, "page"],
      ["type_keys", "allow", undefined, "page"],
    ])
    expect(
      tool("press_keys").preview({ layout: "jis", keys: ["Shift+IntlRo", "Enter"] }, undefined),
    ).toEqual({
      title: "Press keys in the bot's browser?",
      fields: [
        { label: "layout", value: "jis" },
        { label: "keys", value: "Shift+IntlRo, Enter" },
      ],
    })
    expect(tool("type_keys").preview({ layout: "us", text: "ls -l" }, undefined)).toEqual({
      title: "Type text in the bot's browser?",
      fields: [
        { label: "layout", value: "us" },
        { label: "text", value: "ls -l" },
      ],
    })
  })

  it("marks the current tab, presses each key through the helper and says what it did", async () => {
    const helper = fakeHelper(answers())
    const { run, spawned, calls, tool } = setup(helper)
    const result = await tool("press_keys").execute(
      { layout: "jis", keys: ["Shift+IntlRo", "Enter"] },
      run,
    )
    expect(result.text).toBe(
      `Pressed 2 keys with the jis keyboard layout in ${ORIGIN}. Take a browser_take_screenshot to see the screen.`,
    )
    expect(calls).toEqual([
      {
        name: "browser_evaluate",
        args: {
          function: `() => { document.documentElement.setAttribute("data-dsh-keys", "${MARK}"); return "marked" }`,
        },
      },
    ])
    expect(spawned.map((spec) => spec.argv)).toEqual([
      ["node", "/opt/dsh-browser/helper/dsh-browser-keys.mjs"],
    ])
    expect(spawned[0]?.env).toBeUndefined()
    const sent = helper.sent()
    expect(sent[0]).toEqual({ devtools: "127.0.0.1:9222", mark: MARK })
    expect(sent[1]).toMatchObject({
      press: {
        events: [
          { type: "rawKeyDown", key: "Shift", code: "ShiftLeft", modifiers: 8, text: "" },
          { type: "keyDown", key: "_", code: "IntlRo", modifiers: 8, text: "_" },
          { type: "keyUp", key: "_", code: "IntlRo", modifiers: 8 },
          { type: "keyUp", key: "Shift", code: "ShiftLeft", modifiers: 0 },
        ],
      },
    })
    expect(sent[2]).toEqual({
      press: {
        events: [
          {
            type: "keyDown",
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            location: 0,
            modifiers: 0,
            text: "\r",
          },
          { type: "keyUp", key: "Enter", code: "Enter", keyCode: 13, location: 0, modifiers: 0 },
        ],
      },
    })
    expect(sent.at(-1)).toEqual({ finish: true })
    expect(helper.isClosed()).toBe(true)
  })

  it("sends nothing for an unknown key and says which one", async () => {
    const { run, spawned, calls, tool } = setup(fakeHelper(answers()))
    await expect(
      tool("press_keys").execute({ layout: "us", keys: ["Shift+IntlRo"] }, run),
    ).rejects.toThrow('"Shift+IntlRo": "IntlRo" is not a key of the us layout')
    await expect(tool("press_keys").execute({ layout: "us", keys: [] }, run)).rejects.toThrow(
      "keys must list 1 to 64 keys",
    )
    await expect(
      tool("press_keys").execute(
        { layout: "us", keys: Array.from({ length: 65 }, () => "Enter") },
        run,
      ),
    ).rejects.toThrow("keys must list 1 to 64 keys")
    expect([calls, spawned]).toEqual([[], []])
  })

  it("explains a helper's failure by its code and closes the helper", async () => {
    const helper = fakeHelper((lines) => (lines.length === 1 ? { error: "not-found" } : undefined))
    const { run, tool } = setup(helper)
    await expect(
      tool("press_keys").execute({ layout: "us", keys: ["Enter"] }, run),
    ).rejects.toThrow(/the marked tab is gone/)
    expect(helper.isClosed()).toBe(true)
  })

  it("fails when the helper pressed another number of keys", async () => {
    const helper = fakeHelper(answers({ done: { count: 1 } }))
    const { run, tool } = setup(helper)
    await expect(
      tool("press_keys").execute({ layout: "us", keys: ["Enter", "Tab"] }, run),
    ).rejects.toThrow(HelperProtocolError)
  })
})

describe("browser_type_keys", () => {
  it("turns every character into its key press", async () => {
    const helper = fakeHelper(answers())
    const { run, tool } = setup(helper)
    const result = await tool("type_keys").execute({ layout: "jis", text: "A\n" }, run)
    expect(result.text).toBe(
      `Pressed 2 keys with the jis keyboard layout in ${ORIGIN}. Take a browser_take_screenshot to see the screen.`,
    )
    const sent = helper.sent()
    expect(sent[1]).toEqual({
      press: {
        events: [
          {
            type: "rawKeyDown",
            key: "Shift",
            code: "ShiftLeft",
            keyCode: 16,
            location: 1,
            modifiers: 8,
            text: "",
          },
          {
            type: "keyDown",
            key: "A",
            code: "KeyA",
            keyCode: 65,
            location: 0,
            modifiers: 8,
            text: "A",
          },
          { type: "keyUp", key: "A", code: "KeyA", keyCode: 65, location: 0, modifiers: 8 },
          {
            type: "keyUp",
            key: "Shift",
            code: "ShiftLeft",
            keyCode: 16,
            location: 1,
            modifiers: 0,
          },
        ],
      },
    })
    expect(sent[2]).toEqual({
      press: {
        events: [
          {
            type: "keyDown",
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            location: 0,
            modifiers: 0,
            text: "\r",
          },
          { type: "keyUp", key: "Enter", code: "Enter", keyCode: 13, location: 0, modifiers: 0 },
        ],
      },
    })
  })

  it("refuses the whole text and sends nothing when one character has no key", async () => {
    const { run, spawned, calls, tool } = setup(fakeHelper(answers()))
    await expect(tool("type_keys").execute({ layout: "jis", text: "ls é" }, run)).rejects.toThrow(
      'the jis layout cannot type these characters: "é". Nothing was sent.',
    )
    await expect(
      tool("type_keys").execute({ layout: "us", text: "àáâãäåæçèéêë" }, run),
    ).rejects.toThrow(
      /^the us layout cannot type these characters: .* and 2 more. Nothing was sent.$/,
    )
    await expect(tool("type_keys").execute({ layout: "us", text: "" }, run)).rejects.toThrow(
      "text must have 1 to 1000 characters",
    )
    expect([calls, spawned]).toEqual([[], []])
  })
})
