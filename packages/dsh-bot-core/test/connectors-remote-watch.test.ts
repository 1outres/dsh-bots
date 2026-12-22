import { Context } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { createConnectorPanel } from "../src/host/connectors/panel"
import { BotConnectorsRemoteService } from "../src/host/remote"
import type { BotConnectorsSnapshot } from "../src/shared/connectors"
import { brokerSetup, mailConnector } from "./connectors-support"

describe("the bot connectors Remote stream", () => {
  it("skips the snapshot the client already has and sends a changed one", async () => {
    const broker = brokerSetup()
    broker.catalog.register(mailConnector())
    const panel = createConnectorPanel({
      ...broker,
      exists: (botId) => botId !== "nobody",
    })
    const service = new BotConnectorsRemoteService(new Context(), panel)
    const controller = new AbortController()
    const firstStream = service.watch("b1", undefined, controller.signal)[Symbol.asyncIterator]()
    const first = (await firstStream.next()).value as BotConnectorsSnapshot
    expect(first.version).toBeTruthy()

    const resumed = service.watch("b1", first.version, controller.signal)[Symbol.asyncIterator]()
    let settled = false
    const pending = resumed.next().then((result) => {
      settled = true
      return result
    })
    await Promise.resolve()
    expect(settled).toBe(false)

    await panel.configure("b1", "mail", { enabled: true, values: {} })
    const changed = (await pending).value as BotConnectorsSnapshot
    expect(changed.version).not.toBe(first.version)
    expect(changed.connectors[0]?.enabled).toBe(true)

    controller.abort()
    await firstStream.next()
    await resumed.next()
  })
})
