import { readdir, readFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import type { Context } from "@deepseek-ai/cordis"
import { type Bot, checkTargetContract } from "@loutres/dsh-bot-core"
import type { ConnectorHub, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import {
  createDesktopConnector,
  DESKTOP_CONNECTOR_ID,
  DESKTOP_MINIMUM_SPEC,
} from "./host/connector"
import { DesktopControl } from "./host/control"
import type { VmSourceFile } from "./host/vm/files"

export {
  createDesktopConnector,
  DESKTOP_CONNECTOR_ID,
  DESKTOP_MINIMUM_SPEC,
} from "./host/connector"
export { DesktopControl, type DesktopController, type DesktopControlView } from "./host/control"

export const name = "bot-connector-desktop"
export const BOT_DESKTOP_SERVICE = "botDesktop"
const BOT_SERVICE = "bot"
const CONNECTOR_HUB = "connectorHub"
export const inject = [BOT_SERVICE, CONNECTOR_HUB]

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

const VM_DIRECTORY = fileURLToPath(new URL("../../rows/connector-desktop/vm/", import.meta.url))
const ICON_URL = new URL("../../rows/connector-desktop/icon.svg", import.meta.url)

export async function readVmSources(directory: string = VM_DIRECTORY): Promise<VmSourceFile[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith(".pyc"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.split(sep).includes("__pycache__"))
    .sort()
  return Promise.all(
    files.map(async (path) => ({
      path: relative(directory, path).split(sep).join("/"),
      data: new Uint8Array(await readFile(path)),
    })),
  )
}

export async function readDesktopIcon(): Promise<ConnectorIcon> {
  const svg = await readFile(ICON_URL, "utf8")
  return { kind: "image", url: `data:image/svg+xml,${encodeURIComponent(svg)}` }
}

export async function apply(ctx: Context): Promise<void> {
  const bot = botOf(ctx)
  const hub = hubOf(ctx)
  checkTargetContract(hub)
  const sources = await readVmSources()
  const icon = await readDesktopIcon()
  const control = new DesktopControl(() => Date.now())
  const connector = createDesktopConnector({
    sources,
    control,
    icon,
    deadline: (ms) => AbortSignal.timeout(ms),
    vaultKit: bot.vaultKit(),
    now: () => Date.now(),
  })
  ctx.provide(BOT_DESKTOP_SERVICE, control)
  ctx.effect(() => hub.registerConnector(connector), "desktop: connector")
  ctx.effect(
    () => bot.registerConnectorTraffic(DESKTOP_CONNECTOR_ID, "environment"),
    "desktop: where its traffic leaves",
  )
  ctx.effect(
    () => bot.registerConnectorMinimum(DESKTOP_CONNECTOR_ID, DESKTOP_MINIMUM_SPEC),
    "desktop: minimum VM spec",
  )
}
