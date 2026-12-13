import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Context } from "@deepseek-ai/cordis"
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths"
import type { Bot } from "@loutres/dsh-bot-core"
import {
  createDownload,
  DOWNLOAD_CONNECT_MS,
  DOWNLOAD_IDLE_MS,
  httpsOnly,
} from "./host/bridge/download"
import { pathExists } from "./host/bridge/host-check"
import { BRIDGE_RELEASE } from "./host/bridge/release"
import { mountProton } from "./host/proton/plugin"
import { createProtonRuntime } from "./host/proton/runtime"
import { readHostEnvironment } from "./host-environment"

export const name = "bot-connector-proton"
const BOT = "bot"
export const inject = ["bot"]

function botOf(ctx: Context): Bot {
  const bot = ctx.get(BOT) as Bot | undefined
  if (bot === undefined) throw new Error(`the "${BOT}" service is not available; inject it`)
  return bot
}

export const dataDirectory = () => join(resolveDshHome(), name)

const PROTO_PATH = fileURLToPath(
  new URL("../../rows/connector-proton/proto/bridge.proto", import.meta.url),
)

const later = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

export function apply(ctx: Context): void {
  const bot = botOf(ctx)
  const runtime = createProtonRuntime({
    dataDirectory: dataDirectory(),
    release: BRIDGE_RELEASE,
    protoPath: PROTO_PATH,
    host: readHostEnvironment(),
    parentPid: process.pid,
    uid: process.getuid?.() ?? -1,
    platform: process.platform,
    arch: process.arch,
    download: createDownload({
      allowed: httpsOnly,
      later,
      connectMs: DOWNLOAD_CONNECT_MS,
      idleMs: DOWNLOAD_IDLE_MS,
    }),
    exists: pathExists,
    later,
    now: () => Date.now(),
    newId: () => randomUUID(),
    warn: (message) => ctx.logger.warn(message),
  })
  mountProton(ctx, {
    bot,
    runtime,
    now: () => Date.now(),
    newId: () => randomUUID(),
    warn: (message) => ctx.logger.warn(message),
  })
}
