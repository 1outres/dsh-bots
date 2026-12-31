import { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import { VAULT_KIT } from "@loutres/dsh-bot-core"
import type { AnyConnectorDefinition, ConnectorHub } from "@loutres/dsh-connectors/contract"
import { McpProtocolError } from "@loutres/dsh-connectors/mcp"
import { describe, expect, it } from "vitest"
import { GENERATED_SERVER } from "../../src/connector-browser/host/catalog"
import { createBrowserConnector } from "../../src/connector-browser/host/connector"
import { chromeVersion } from "../../src/connector-browser/host/preparation"
import { imageOf, resultOf } from "../../src/connector-browser/host/result"
import { browserRunOf } from "../../src/connector-browser/host/run"
import type { BrowserAttachment } from "../../src/connector-browser/host/session"
import type { DesktopOperated } from "../../src/connector-browser/host/tool"
import { apply, readBrowserIcon, readBrowserInstallation } from "../../src/connector-browser/index"
import {
  ACCOUNT,
  browserRun,
  CHROME_VERSION,
  contextOf,
  deadline,
  fakeEnvironment,
  fakeProcess,
  playwrightAnswers,
} from "./support"

const PNG = Buffer.from("iVBORw0KGgo=", "base64").toString("base64")
const installation = await readBrowserInstallation()
const icon = await readBrowserIcon()
const SHRINKWRAP = new TextDecoder().decode(installation.mcp.shrinkwrap)

const HELPERS = new Map(
  installation.helper.files.map((file) => [
    `cat -- /opt/dsh-browser/helper/${file.name}`,
    new TextDecoder().decode(file.data),
  ]),
)

function vm(
  options: {
    shrinkwrap?: string
    tools?: readonly unknown[]
    chrome?: string
    helpersMissing?: boolean
  } = {},
) {
  return fakeEnvironment(
    (command) => {
      const line = command.argv.join(" ")
      if (line.startsWith("sh -c id -u")) return { stdoutText: ACCOUNT }
      const helper = HELPERS.get(line)
      if (helper !== undefined) {
        return options.helpersMissing === true ? { exitCode: 1 } : { stdoutText: helper }
      }
      if (line === "cat -- /opt/dsh-browser/mcp/npm-shrinkwrap.json") {
        return { stdoutText: options.shrinkwrap ?? SHRINKWRAP }
      }
      if (line.startsWith("curl")) return { stdoutText: options.chrome ?? CHROME_VERSION }
      return {}
    },
    () =>
      fakeProcess(playwrightAnswers(options.tools === undefined ? {} : { tools: options.tools }))
        .process,
  )
}

const connector = (desktop: DesktopOperated = { view: () => ({ controller: "agent" as const }) }) =>
  createBrowserConnector({
    generated: GENERATED_SERVER,
    installation,
    icon,
    desktop,
    kit: VAULT_KIT,
    mark: () => "0".repeat(32),
    deadline,
  })

const context = (environment: ReturnType<typeof vm>["environment"]) => contextOf(environment)

describe("the browser connector", () => {
  it("requires the desktop, the bot target and its capabilities", () => {
    expect(connector()).toMatchObject({
      id: "browser",
      sessions: { bot: "bot" },
      requires: {
        capabilities: ["bot.environment", "bot.vault"],
        targetKinds: ["bot"],
        connectors: ["desktop"],
      },
    })
    expect(connector().tools.every((tool) => tool.exclusive === "page")).toBe(true)
    expect(connector().tools.find((tool) => tool.name === "snapshot")?.readOnly).toBe(true)
    expect(connector().tools.find((tool) => tool.name === "click")?.readOnly).toBe(false)
  })

  it("needs logins for its vault tools and keeps no snapshot for them", () => {
    const vaultTools = connector().tools.filter(
      (tool) => tool.requires?.includes("bot.vault") === true,
    )
    expect(vaultTools.map((tool) => tool.name).sort()).toEqual(["fill_credential", "use_passkey"])
    expect(
      vaultTools.filter((tool) => tool.snapshot !== undefined).map((tool) => tool.name),
    ).toEqual([])
  })
})

describe("the browser row", () => {
  function mount(contract = "0.3.0") {
    const ctx = new Context()
    const registered: AnyConnectorDefinition[] = []
    ctx.provide("bot", {
      vaultKit: () => VAULT_KIT,
      registerConnectorTraffic: () => () => {},
    } as unknown as Bot)
    ctx.provide("connectorHub", {
      contract,
      registerConnector: (definition: AnyConnectorDefinition) => {
        registered.push(definition)
        return () => {}
      },
    } as unknown as ConnectorHub)
    ctx.provide("botDesktop", { view: () => ({ controller: "agent" }) })
    return { ctx, registered }
  }

  it("registers the connector with connectorHub", async () => {
    const row = mount()
    await apply(row.ctx)
    expect(row.registered.map((definition) => definition.id)).toEqual(["browser"])
  })

  it("refuses a connectorHub of another contract and registers nothing", async () => {
    const row = mount("0.1.0")
    await expect(apply(row.ctx)).rejects.toThrow(/^connector-hub の契約 0\.1\.0/)
    expect(row.registered).toEqual([])
  })
})

describe("preparing the browser", () => {
  it("checks Playwright MCP, the desktop's Chrome and the server's tools, installing nothing when the shrinkwrap matches", async () => {
    const machine = vm()
    const steps: string[] = []
    await connector().preparation?.prepare(context(machine.environment), (step) => steps.push(step))
    expect(steps).toEqual([
      "reading the bot's account",
      "checking Playwright MCP",
      "checking the login helpers",
      "checking the desktop's Chrome",
      "checking Playwright MCP's tools",
    ])
    expect(machine.commands.some((command) => command.argv.includes("sudo"))).toBe(false)
    expect(machine.spawned[0]?.argv.slice(0, 2)).toEqual([
      "node",
      "/opt/dsh-browser/mcp/node_modules/@playwright/mcp/cli.js",
    ])
  })

  it("installs the pinned tree with the image's script when the installed shrinkwrap differs", async () => {
    const machine = vm({ shrinkwrap: "{}" })
    const steps: string[] = []
    await connector().preparation?.prepare(context(machine.environment), (step) => steps.push(step))
    expect(steps).toContain(`installing Playwright MCP ${GENERATED_SERVER.version}`)
    expect([...machine.files.keys()]).toEqual([
      "/home/bot/.cache/dsh-browser/staging/package.json",
      "/home/bot/.cache/dsh-browser/staging/npm-shrinkwrap.json",
      "/home/bot/.cache/dsh-browser/staging/install-mcp.sh",
    ])
    expect(machine.commands.map((command) => command.argv.join(" "))).toContain(
      "sudo -n sh /home/bot/.cache/dsh-browser/staging/install-mcp.sh /home/bot/.cache/dsh-browser/staging /opt/dsh-browser/mcp",
    )
  })

  it("installs the login helpers as root with the image's script when one differs", async () => {
    const machine = vm({ helpersMissing: true })
    const steps: string[] = []
    await connector().preparation?.prepare(context(machine.environment), (step) => steps.push(step))
    expect(steps).toContain("installing the login helpers")
    const stage = "/home/bot/.cache/dsh-browser/helper-staging"
    expect([...machine.files.keys()]).toEqual([
      ...installation.helper.files.map((file) => `${stage}/${file.name}`),
      `${stage}/install-helper.sh`,
    ])
    expect(machine.commands.map((command) => command.argv.join(" "))).toContain(
      `sudo -n sh ${stage}/install-helper.sh ${stage} /opt/dsh-browser/helper`,
    )
  })

  it("fails when the server lists other tools than were generated, or DevTools is not Chrome's", async () => {
    const changed = vm({ tools: GENERATED_SERVER.tools.slice(1) })
    await expect(
      connector().preparation?.prepare(context(changed.environment), () => {}),
    ).rejects.toThrow(/lists other tools .*is missing/)
    const notChrome = vm({ chrome: JSON.stringify({ Browser: "Firefox/1" }) })
    await expect(
      connector().preparation?.prepare(context(notChrome.environment), () => {}),
    ).rejects.toThrow(/not Chrome's DevTools/)
    expect(chromeVersion(CHROME_VERSION)).toBe("Chrome/158.0.8127.88")
  })
})

function runOf(
  server: BrowserAttachment,
  admit: string | null = "ok",
): ReturnType<typeof browserRun> {
  const { environment } = vm()
  return browserRun(environment, server, { admit })
}

const resultRun = (server: BrowserAttachment, admit: string | null = "ok") =>
  browserRunOf(runOf(server, admit), false)

describe("a browser tool", () => {
  it("calls the upstream tool and notes a reconnection once", async () => {
    const browser = connector()
    const machine = vm()
    const open = () => browser.attachment?.open(context(machine.environment))
    const first = await open()
    const navigate = browser.tools.find((tool) => tool.name === "navigate")
    if (first === undefined || navigate === undefined) throw new Error("no attachment")
    await expect(
      navigate.execute({ url: "https://example.com" }, runOf(first.value)),
    ).resolves.toEqual({
      text: "ran browser_navigate",
    })
    const second = await open()
    if (second === undefined) throw new Error("no attachment")
    const again = await navigate.execute({ url: "https://example.com" }, runOf(second.value))
    expect(again.text).toMatch(/^Note: the connection to the browser was opened again/)
    expect((await navigate.execute({ url: "x" }, runOf(second.value))).text).toBe(
      "ran browser_navigate",
    )
  })
})

describe("the browser and the desktop's control", () => {
  it("refuses write tools while a person operates the desktop, but still runs reading tools", async () => {
    let controller: "agent" | "human" = "agent"
    const browser = connector({ view: () => ({ controller }) })
    const machine = vm()
    const attachment = await browser.attachment?.open(context(machine.environment))
    if (attachment === undefined) throw new Error("no attachment")
    const click = browser.tools.find((tool) => tool.name === "click")
    const snapshot = browser.tools.find((tool) => tool.name === "snapshot")
    if (click === undefined || snapshot === undefined) throw new Error("no browser tools")
    controller = "human"
    await expect(click.execute({}, runOf(attachment.value))).rejects.toThrow(/^USER_IN_CONTROL/)
    await expect(snapshot.execute({}, runOf(attachment.value))).resolves.toEqual({
      text: "ran browser_snapshot",
    })
  })
})

describe("a Playwright MCP result", () => {
  it("returns the text and admits the images for the calling model", async () => {
    const server = {} as BrowserAttachment
    const run = runOf(server)
    const result = await resultOf(
      {
        content: [
          { type: "text", text: "### Result" },
          { type: "image", data: PNG, mimeType: "image/png" },
        ],
        isError: false,
      },
      browserRunOf(run, false),
    )
    expect(result).toEqual({
      text: "### Result",
      images: [expect.objectContaining({ id: "img-1" })],
    })
    expect(run.admitted[0]?.mediaType).toBe("image/png")
  })

  it("fails with the server's error, a model without images, or a bad image", async () => {
    const server = {} as BrowserAttachment
    await expect(
      resultOf(
        { content: [{ type: "text", text: "### Error\nno page" }], isError: true },
        resultRun(server),
      ),
    ).rejects.toThrow("no page")
    await expect(
      resultOf(
        { content: [{ type: "image", data: PNG, mimeType: "image/png" }], isError: false },
        resultRun(server, "the model does not take images"),
      ),
    ).rejects.toThrow(/cannot show the image: the model does not take images/)
    expect(
      await resultOf(
        { content: [{ type: "image", data: PNG, mimeType: "image/png" }], isError: false },
        resultRun(server, null),
      ),
    ).toEqual({ text: expect.stringMatching(/image was left out/) })
    const admittedFirst = runOf(server)
    await expect(
      resultOf(
        {
          content: [
            { type: "image", data: PNG, mimeType: "image/png" },
            { type: "audio", data: "YWJj", mimeType: "audio/wav" },
          ],
          isError: false,
        },
        browserRunOf(admittedFirst, false),
      ),
    ).rejects.toThrow(/content 2 is neither text nor an image/)
    expect(admittedFirst.admitted).toHaveLength(0)
    await expect(
      resultOf(
        {
          content: [{ type: "audio", data: "YWJj", mimeType: "audio/wav" }],
          isError: false,
        },
        resultRun(server),
      ),
    ).rejects.toThrow(McpProtocolError)
    await expect(
      resultOf(
        {
          content: [{ type: "resource_link", uri: "file:///a.txt", name: "a.txt" }],
          isError: false,
        },
        resultRun(server),
      ),
    ).rejects.toThrow(/content 1 is neither text nor an image/)
    expect(() => imageOf({ data: PNG, mimeType: "image/svg+xml" })).toThrow(/svg/)
    expect(() => imageOf({ data: "***", mimeType: "image/png" })).toThrow(/base64/)
  })
})
