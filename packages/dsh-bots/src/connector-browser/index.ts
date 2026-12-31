import { randomBytes } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import type { Context } from "@deepseek-ai/cordis"
import { type Bot, checkTargetContract } from "@loutres/dsh-bot-core"
import type { ConnectorHub, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import { GENERATED_SERVER } from "./host/catalog"
import { createBrowserConnector } from "./host/connector"
import type { BrowserInstallation } from "./host/preparation"
import type { DesktopOperated } from "./host/tool"
import { BROWSER_CONNECTOR_ID } from "./shared/connector"

export { GENERATED_SERVER } from "./host/catalog"
export { createBrowserConnector } from "./host/connector"
export { BROWSER_CONNECTOR_ID } from "./shared/connector"

export const name = "bot-connector-browser"
const BOT_SERVICE = "bot"
const CONNECTOR_HUB = "connectorHub"
const DESKTOP = "botDesktop"
export const inject = [BOT_SERVICE, CONNECTOR_HUB, DESKTOP]

function botOf(ctx: Context): Bot {
  const bot = ctx.get(BOT_SERVICE) as Bot | undefined
  if (bot === undefined) throw new Error(`the "${BOT_SERVICE}" service is not available; inject it`)
  return bot
}

function hubOf(ctx: Context): ConnectorHub {
  const hub = ctx.get(CONNECTOR_HUB) as ConnectorHub | undefined
  if (hub === undefined)
    throw new Error(`the "${CONNECTOR_HUB}" service is not available; inject it`)
  return hub
}

function desktopOf(ctx: Context): DesktopOperated {
  const desktop = ctx.get(DESKTOP) as DesktopOperated | undefined
  if (desktop === undefined) throw new Error(`the "${DESKTOP}" service is not available; inject it`)
  return desktop
}

const VM = new URL("../../rows/connector-browser/vm/", import.meta.url)
const ICON_URL = new URL("../../rows/connector-browser/icon.svg", import.meta.url)

export async function readBrowserInstallation(directory: URL = VM): Promise<BrowserInstallation> {
  const read = async (path: string) => new Uint8Array(await readFile(new URL(path, directory)))
  const helpers = (await readdir(new URL("helper/", directory)))
    .filter((name) => name.endsWith(".mjs"))
    .sort()
  return {
    mcp: {
      packageJson: await read("mcp/package.json"),
      shrinkwrap: await read("mcp/npm-shrinkwrap.json"),
      script: await read("install-mcp.sh"),
    },
    helper: {
      files: await Promise.all(
        helpers.map(async (name) => ({ name, data: await read(`helper/${name}`) })),
      ),
      script: await read("install-helper.sh"),
    },
  }
}

export async function readBrowserIcon(): Promise<ConnectorIcon> {
  const svg = await readFile(ICON_URL, "utf8")
  return { kind: "image", url: `data:image/svg+xml,${encodeURIComponent(svg)}` }
}

export async function apply(ctx: Context): Promise<void> {
  const bot = botOf(ctx)
  const hub = hubOf(ctx)
  checkTargetContract(hub)
  const desktop = desktopOf(ctx)
  const connector = createBrowserConnector({
    generated: GENERATED_SERVER,
    installation: await readBrowserInstallation(),
    icon: await readBrowserIcon(),
    desktop,
    kit: bot.vaultKit(),
    mark: () => randomBytes(16).toString("hex"),
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  ctx.effect(() => hub.registerConnector(connector), "browser: connector")
  ctx.effect(
    () => bot.registerConnectorTraffic(BROWSER_CONNECTOR_ID, "environment"),
    "browser: where its traffic leaves",
  )
}
