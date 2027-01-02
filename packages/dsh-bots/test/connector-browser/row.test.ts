import { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import { expect, it } from "vitest"
import { apply } from "../../src/connector-browser/index"
import { VAULT_KIT } from "../connector-android/support"

it("says that the browser's traffic leaves from the bot's environment", async () => {
  const ctx = new Context()
  const traffic: unknown[] = []
  ctx.provide("bot", {
    vaultKit: () => VAULT_KIT,
    registerConnectorTraffic: (id: string, from: string) => {
      traffic.push({ id, from })
      return () => {}
    },
  } as unknown as Bot)
  ctx.provide("connectorHub", {
    contract: "0.4.0",
    registerConnector: () => () => {},
  } as unknown as ConnectorHub)
  ctx.provide("botDesktop", {})
  await apply(ctx)
  expect(traffic).toEqual([{ id: "browser", from: "environment" }])
})
