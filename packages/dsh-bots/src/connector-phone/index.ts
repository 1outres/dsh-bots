import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { fileURLToPath } from "node:url"
import type { Context } from "@deepseek-ai/cordis"
import z from "@deepseek-ai/schemastery"
import { type Bot, checkTargetContract } from "@loutres/dsh-bot-core"
import type { ConnectorHub, ConnectorIcon } from "@loutres/dsh-connectors/contract"
import type { ScreenClock } from "../android-device"
import { HumanControl } from "../handoff"
import { phoneBots } from "./host/bots"
import { createPhoneConnector } from "./host/connector"
import { PhoneDesk } from "./host/desk"
import { createPhoneAgents } from "./host/device/service"
import { checkInventory, type PhoneSpec } from "./host/inventory"
import { PHONE_DOMAIN } from "./host/pool/domain"
import { openPoolStore, type PoolRecords } from "./host/pool/store"
import { phoneRoutes } from "./host/route"
import { createTicker } from "./host/ticker"
import { PHONE_HANDOFF } from "./host/wording"
import { withTemporaryApk } from "./node/files"
import { startProcess } from "./node/process"
import { PHONE_CONNECTOR_ID } from "./shared/connector"

export const name = "bot-connector-phone"
const BOT_SERVICE = "bot"
const CONNECTOR_HUB = "connectorHub"
const STORAGE = "storageDomain"
export const inject = ["bot", CONNECTOR_HUB, STORAGE]

const CHECK_EVERY_MS = 30_000
const CLOSE_WITHIN_MS = 4_000
const AGENT_SCRIPT = fileURLToPath(
  new URL("../../rows/connector-phone/agent/run.py", import.meta.url),
)
const HELPER_DIRECTORY = fileURLToPath(new URL("../../rows/android-device/helper", import.meta.url))
const ICON_URL = new URL("../../rows/connector-phone/icon.svg", import.meta.url)

export interface Config {
  adb: string
  python: string
  phones: PhoneSpec[]
}

export const Config: z<Config> = z.object({
  adb: z
    .string()
    .default("adb")
    .description("The adb program on the DSH Host, a name on its PATH or an absolute path."),
  python: z
    .string()
    .default("python3")
    .description(
      "Python 3.11 or later on the DSH Host, a name on its PATH or an absolute path. The screen in the Phone panel also needs its Pillow package.",
    ),
  phones: z
    .array(
      z.object({
        id: z
          .string()
          .required()
          .description("A short name that never changes, like phone-1 (a-z, 0-9 and -)."),
        serial: z.string().required().description("The phone's serial in `adb devices`."),
        model: z.string().required().description("The model, for people and bots to read."),
        ssid: z
          .string()
          .required()
          .description("The only Wi-Fi network this phone may use. No other phone shares it."),
        vlan: z
          .number()
          .required()
          .description("The VLAN behind that network, 1 to 4094. No other phone shares it."),
        mac: z
          .string()
          .default("")
          .description(
            "The MAC the phone uses on that network, in lower case. Only a bot with a VPN exit needs it (docs/specs/bot-phone.md).",
          ),
      }),
    )
    .default([])
    .description("The Android phones connected to the DSH Host by USB."),
}) as z<Config>

interface PhoneDomain {
  table(name: "pool"): PoolRecords
  close(): Promise<void>
}

interface StorageDomains {
  open(spec: typeof PHONE_DOMAIN): Promise<PhoneDomain>
}

function serviceOf<T>(ctx: Context, service: string): T {
  const found = ctx.get(service) as T | undefined
  if (found === undefined) throw new Error(`the "${service}" service is not available; inject it`)
  return found
}

async function readPhoneIcon(): Promise<ConnectorIcon> {
  const svg = await readFile(ICON_URL, "utf8")
  return { kind: "image", url: `data:image/svg+xml,${encodeURIComponent(svg)}` }
}

function hostEnvironment(): Readonly<Record<string, string>> {
  const { PATH } = process.env
  return { HOME: homedir(), ...(PATH === undefined ? {} : { PATH }) }
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const bot = serviceOf<Bot>(ctx, BOT_SERVICE)
  const hub = serviceOf<ConnectorHub>(ctx, CONNECTOR_HUB)
  checkTargetContract(hub)
  const inventory = checkInventory(config.phones)
  const icon = await readPhoneIcon()
  const deadline = (ms: number) => AbortSignal.timeout(ms)
  const warn = (message: string) => ctx.logger.warn(message)

  const domain = await serviceOf<StorageDomains>(ctx, STORAGE).open(PHONE_DOMAIN)
  const store = openPoolStore(domain.table("pool"), {
    now: () => Date.now(),
    newMark: () => randomUUID(),
  })
  const agents = createPhoneAgents({
    start: startProcess,
    python: config.python,
    adb: config.adb,
    script: AGENT_SCRIPT,
    helper: HELPER_DIRECTORY,
    env: hostEnvironment(),
    deadline,
    vaultKit: bot.vaultKit(),
  })
  const exitPhones = bot.exitPhones()
  const desk = new PhoneDesk({
    inventory,
    store,
    connections: agents,
    routes: phoneRoutes(exitPhones),
    bots: phoneBots(bot, hub),
    warn,
  })
  const clock: ScreenClock = {
    now: () => Date.now(),
    later(ms, work) {
      const timer = setTimeout(work, ms)
      return () => clearTimeout(timer)
    },
  }
  const control = new HumanControl(clock.now, PHONE_HANDOFF)
  const ticker = createTicker({
    everyMs: CHECK_EVERY_MS,
    async work() {
      await desk.sweep()
    },
    later: clock.later,
    warn,
  })
  ctx.effect(
    () => async () => {
      ticker.stop()
      await desk.close(deadline(CLOSE_WITHIN_MS))
      await agents.close()
      await store.settled()
      await domain.close()
    },
    "phone: pool, agents and storage",
  )
  ctx.effect(
    () => bot.registerConnectorTraffic(PHONE_CONNECTOR_ID, "phone"),
    "phone: traffic of an exit bot goes through its exit",
  )
  ctx.effect(
    () =>
      hub.registerConnector(
        createPhoneConnector({ desk, control, icon, clock, deadline, withTemporaryApk }),
      ),
    "phone: connector",
  )
  const recheck = () => {
    desk.enforce()
    ticker.poke()
  }
  ctx.effect(() => hub.entries.subscribe(recheck), "phone: connectors turned on or off")
  ctx.effect(() => bot.onPresetChange(recheck), "phone: bots changed")
  ctx.effect(
    () =>
      exitPhones.subscribe(() => {
        if (desk.routesChanged()) ticker.poke()
      }),
    "phone: routes and VPN exits changed",
  )
  ticker.poke()
}
