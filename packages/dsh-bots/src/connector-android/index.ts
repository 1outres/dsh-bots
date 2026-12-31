import { readdir, readFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import type { Context } from "@deepseek-ai/cordis"
import { type Bot, checkTargetContract } from "@loutres/dsh-bot-core"
import type { ConnectorHub, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import { HumanControl } from "../handoff"
import { ANDROID_MINIMUM_SPEC, createAndroidConnector } from "./host/connector"
import type { VmSourceFile } from "./host/vm/files"
import { ANDROID_HANDOFF } from "./host/wording"
import { ANDROID_CONNECTOR_ID } from "./shared/connector"

export const name = "bot-connector-android"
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

const ROWS_DIRECTORY = fileURLToPath(new URL("../../rows/", import.meta.url))
const ICON_URL = new URL("../../rows/connector-android/icon.svg", import.meta.url)

async function sourcesIn(directory: string, root: string): Promise<VmSourceFile[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true })
  const files = entries
    .filter((entry) => entry.isFile() && !entry.name.endsWith(".pyc"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  return Promise.all(
    files.map(async (path) => ({
      path: root + relative(directory, path).split(sep).join("/"),
      data: new Uint8Array(await readFile(path)),
    })),
  )
}

export async function readAndroidSources(rows: string = ROWS_DIRECTORY): Promise<VmSourceFile[]> {
  return [
    ...(await sourcesIn(join(rows, "connector-android", "vm"), "")),
    ...(await sourcesIn(join(rows, "android-device", "agent"), "agent/")),
    ...(await sourcesIn(join(rows, "android-device", "helper"), "helper/")),
  ]
}

export async function readAndroidIcon(): Promise<ConnectorIcon> {
  const svg = await readFile(ICON_URL, "utf8")
  return { kind: "image", url: `data:image/svg+xml,${encodeURIComponent(svg)}` }
}

export async function apply(ctx: Context): Promise<void> {
  const bot = botOf(ctx)
  const hub = hubOf(ctx)
  checkTargetContract(hub)
  const connector = createAndroidConnector({
    sources: await readAndroidSources(),
    icon: await readAndroidIcon(),
    deadline: (ms) => AbortSignal.timeout(ms),
    vaultKit: bot.vaultKit(),
    control: new HumanControl(() => Date.now(), ANDROID_HANDOFF),
    clock: {
      now: () => Date.now(),
      later(ms, work) {
        const timer = setTimeout(work, ms)
        return () => clearTimeout(timer)
      },
    },
  })
  ctx.effect(() => hub.registerConnector(connector), "android: connector")
  ctx.effect(
    () => bot.registerConnectorTraffic(ANDROID_CONNECTOR_ID, "environment"),
    "android: where its traffic leaves",
  )
  ctx.effect(
    () => bot.registerConnectorMinimum(ANDROID_CONNECTOR_ID, ANDROID_MINIMUM_SPEC),
    "android: minimum VM spec",
  )
}
