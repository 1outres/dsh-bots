import { describe, expect, it } from "vitest"
import { McpUnavailableError } from "../src/mcp/client"
import { McpProtocolError } from "../src/mcp/protocol"
import { createStdioTransport } from "../src/mcp/stdio"
import { fakeProcess } from "./support/mcp"

const first = async (messages: AsyncIterable<unknown>) =>
  (await messages[Symbol.asyncIterator]().next()).value

describe("the stdio transport", () => {
  it("turns each line into one message, across chunks", async () => {
    const fake = fakeProcess()
    const transport = createStdioTransport(fake.process, { maxLineBytes: 1024 })
    const messages = transport.received[Symbol.asyncIterator]()
    fake.push('{"jsonrpc":"2.0","id":1,"result":{"a"')
    fake.push(':1}}\n{"jsonrpc":"2.0","id":2,"result":{}}\n')
    await expect(messages.next()).resolves.toEqual({
      done: false,
      value: { jsonrpc: "2.0", id: 1, result: { a: 1 } },
    })
    await expect(messages.next()).resolves.toEqual({
      done: false,
      value: { jsonrpc: "2.0", id: 2, result: {} },
    })
  })

  it("sends a message as one line", async () => {
    const fake = fakeProcess()
    const transport = createStdioTransport(fake.process, { maxLineBytes: 1024 })
    await transport.send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
    expect(new TextDecoder().decode(fake.written[0])).toBe(
      '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}\n',
    )
  })

  it("refuses a line that is not JSON", async () => {
    const fake = fakeProcess()
    const transport = createStdioTransport(fake.process, { maxLineBytes: 1024 })
    fake.push("not json\n")
    const message = first(transport.received)
    await expect(message).rejects.toThrow(McpProtocolError)
    await expect(message).rejects.toThrow(/not JSON/)
  })

  it("refuses a line longer than the limit", async () => {
    const fake = fakeProcess()
    const transport = createStdioTransport(fake.process, { maxLineBytes: 16 })
    fake.push("x".repeat(40))
    await expect(first(transport.received)).rejects.toThrow(/longer than 16 bytes/)
  })

  it("says the process ended when its output ends", async () => {
    const fake = fakeProcess()
    const transport = createStdioTransport(fake.process, { maxLineBytes: 1024 })
    const messages = transport.received[Symbol.asyncIterator]()
    const next = messages.next()
    fake.end()
    await expect(next).rejects.toThrow(McpUnavailableError)
    await expect(next).rejects.toThrow(/process ended/)
  })

  it("ends the input and stops reading when it is closed", async () => {
    const fake = fakeProcess()
    const transport = createStdioTransport(fake.process, { maxLineBytes: 1024 })
    const next = first(transport.received)
    await transport.close()
    await expect(next).rejects.toThrow(/closed/)
  })
})
