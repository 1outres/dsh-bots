import {
  type AnyConnectorDefinition,
  defineConnector,
  type TargetRef,
} from "@loutres/dsh-connectors/contract"
import { describe, expect, it } from "vitest"
import { createConnectorMinimums } from "../src/host/target/admission"
import { createCreationWiring } from "../src/host/target/creation"
import { createBotTargetKind } from "../src/host/target/kind"
import { connectorHubFixture } from "./support/connector-hub"

const bot: TargetRef = { kind: "bot", id: "b1" }

function connector(id: string, name: string): AnyConnectorDefinition {
  return defineConnector({
    id,
    name: { en: name },
    description: { en: name },
    icon: { kind: "builtin", name: "desktop" },
    tools: [],
  })
}

async function setup(options: { readonly browser?: boolean; readonly listed?: boolean } = {}) {
  const platform = await connectorHubFixture()
  platform.hub.registerConnector(connector("desktop", "Desktop"))
  if (options.browser !== false) platform.hub.registerConnector(connector("browser", "Browser"))
  platform.hub.registerTargetKind(
    createBotTargetKind({
      targets: {
        list: () => (options.listed === false ? [] : [{ ...bot, title: "Bot" }]),
        subscribe: () => () => {},
      },
      capabilities: () => ({
        keys: [],
        open: () => {
          throw new Error("no capability")
        },
      }),
      environmentState: () => ({ ready: true, generation: "g1" }),
      admit: () => ({ admitted: true }),
      escalate: (request) => request.permission,
      broker: { submit: async () => ({ kind: "refused", reason: "not asked" }) },
    }),
  )
  const minimums = createConnectorMinimums()
  minimums.register("desktop", { cpus: 2, memoryMiB: 4096 })
  minimums.register("browser", { memoryMiB: 3072 })
  const creation = createCreationWiring({ hub: platform.hub, minimums })
  return { platform, creation, minimums }
}

const input = (workstation: boolean) =>
  ({ workstation }) as Parameters<ReturnType<typeof createCreationWiring>["created"]>[1]

describe("the creation option of the bot target", () => {
  it("offers the workstation option when the platform has desktop and browser", async () => {
    const { platform, creation } = await setup()
    try {
      expect(creation.offer()).toEqual([
        {
          option: "workstation",
          needs: [
            { connector: "Desktop", minimum: { cpus: 2, memoryMiB: 4096 } },
            { connector: "Browser", minimum: { memoryMiB: 3072 } },
          ],
        },
      ])
      expect(creation.needs({ workstation: true })).toEqual([
        { connector: "Desktop", minimum: { cpus: 2, memoryMiB: 4096 } },
        { connector: "Browser", minimum: { memoryMiB: 3072 } },
      ])
      expect(creation.needs({ workstation: false })).toEqual([])
    } finally {
      await platform.dispose()
    }
  })

  it("offers nothing while one of the two connectors is missing", async () => {
    const { platform, creation } = await setup({ browser: false })
    try {
      expect(creation.offer()).toEqual([])
      await expect(creation.created("b1", input(true))).resolves.toBeUndefined()
      expect(platform.hub.entries.list()).toEqual([])
    } finally {
      await platform.dispose()
    }
  })

  it("adds desktop and then browser in the bot's scope when the bot is created with it", async () => {
    const { platform, creation } = await setup()
    try {
      await creation.created("b1", input(true))
      expect(platform.hub.entries.list().map((entry) => [entry.source.input, entry.scope])).toEqual(
        [
          [{ connector: "desktop" }, { kind: "target", target: bot }],
          [{ connector: "browser" }, { kind: "target", target: bot }],
        ],
      )
      await creation.created("b2", input(false))
      expect(platform.hub.entries.list()).toHaveLength(2)
    } finally {
      await platform.dispose()
    }
  })

  it("refuses to add entries to a bot the target kind does not list", async () => {
    const { platform, creation } = await setup({ listed: false })
    try {
      await expect(creation.created("b1", input(true))).rejects.toThrow(
        'could not be added to bot "b1": target "bot/b1" is not listed',
      )
    } finally {
      await platform.dispose()
    }
  })
})
