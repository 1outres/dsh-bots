import { randomUUID } from "node:crypto"
import type { Context } from "@deepseek-ai/cordis"
import type { Bot } from "@loutres/dsh-bot-core"
import { createMatrixChannel } from "./host/channel"
import { createMatrixApi } from "./host/client-server/api"
import type { MatrixFetch } from "./host/client-server/http"
import { createMatrixSignIn } from "./host/client-server/sign-in"
import type { MatrixSignIn, OpenMatrixApi } from "./host/matrix"
import type { Scheduler } from "./host/ports"
import {
  type AccountRecord,
  type CardRecord,
  type CursorRecord,
  type DigestRecord,
  type HomeRecord,
  type IncidentRecord,
  MATRIX_DOMAIN,
  type MatrixDomainSpec,
  type MatrixTables,
  type RecordTable,
} from "./host/records/domain"

export { createMatrixBridge } from "./host/bridge"
export { MATRIX_CAPABILITIES } from "./host/channel"
export { DM_HOME, HOME_SOURCE, MATRIX_FIELDS, OWNERS_SOURCE } from "./host/fields"
export { HomeserverRefusal } from "./host/homeserver"
export type { BotAccount, MatrixIdentity } from "./host/identity"
export { MXID_PATTERN, matrixTo, serverNameOf } from "./host/ids"
export {
  isMatrixError,
  type MatrixAccessTokens,
  type MatrixApi,
  MatrixError,
  type MatrixEvent,
  type MatrixMember,
  type MatrixSignIn,
  type OpenMatrixApi,
} from "./host/matrix"
export type { Scheduler } from "./host/ports"
export { type AccountRecords, openAccountRecords } from "./host/records/accounts"
export { forgetBotRecords, forgetDeletedBots } from "./host/records/bots"
export { openCursorRecords } from "./host/records/cursors"
export { MATRIX_ACCOUNT_DOMAIN, type MatrixTables } from "./host/records/domain"
export { type HomeRecords, openHomeRecords } from "./host/records/homes"
export { imageOf, personOf } from "./host/settings/people"
export { MIN_VERSION, supportsVersion } from "./host/settings/versions"

export const name = "bot-matrix"
const BOT = "bot"
const STORAGE = "storageDomain"
export const inject = ["bot", "storageDomain"]

interface MatrixDomain {
  table(name: "accounts"): RecordTable<AccountRecord>
  table(name: "homes"): RecordTable<HomeRecord>
  table(name: "cursors"): RecordTable<CursorRecord>
  table(name: "cards"): RecordTable<CardRecord>
  table(name: "digests"): RecordTable<DigestRecord>
  table(name: "incidents"): RecordTable<IncidentRecord>
  close(): Promise<void>
}

interface StorageDomains {
  open(spec: MatrixDomainSpec): Promise<MatrixDomain>
}

function serviceOf<T>(ctx: Context, name: string): T {
  const service = ctx.get(name) as T | undefined
  if (service === undefined) throw new Error(`the "${name}" service is not available; inject it`)
  return service
}

const matrixFetch: MatrixFetch = async (url, init) => {
  const response = await fetch(url, {
    method: init.method,
    headers: init.headers,
    ...(init.body === undefined
      ? {}
      : { body: typeof init.body === "string" ? init.body : new Uint8Array(init.body) }),
    signal: init.signal,
    redirect: init.redirect,
  })
  return {
    status: response.status,
    ok: response.ok,
    headers: response.headers,
    json: () => response.json(),
    arrayBuffer: () => response.arrayBuffer(),
    body: response.body as AsyncIterable<Uint8Array> | null,
  }
}

export interface MatrixHost {
  readonly tables: MatrixTables
  readonly scheduler: Scheduler
  readonly open: OpenMatrixApi
  readonly signIn: MatrixSignIn
  readonly bot: Bot
}

export async function openMatrixHost(
  ctx: Context,
  spec: MatrixDomainSpec,
  row: string,
): Promise<MatrixHost> {
  const domain = await serviceOf<StorageDomains>(ctx, STORAGE).open(spec)
  ctx.effect(() => () => domain.close(), `${row}: storage domain`)
  const timers = new Set<ReturnType<typeof setTimeout>>()
  ctx.effect(
    () => () => {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    },
    `${row}: timers`,
  )
  const scheduler: Scheduler = {
    later(ms, work) {
      const timer = setTimeout(() => {
        timers.delete(timer)
        work()
      }, ms)
      timers.add(timer)
      return () => {
        clearTimeout(timer)
        timers.delete(timer)
      }
    },
  }
  return {
    tables: {
      accounts: domain.table("accounts"),
      homes: domain.table("homes"),
      cursors: domain.table("cursors"),
      cards: domain.table("cards"),
      digests: domain.table("digests"),
      incidents: domain.table("incidents"),
    },
    scheduler,
    open: (homeserver, token, tokenOwner) =>
      createMatrixApi(
        { fetch: matrixFetch, scheduler, newId: randomUUID },
        homeserver,
        token,
        tokenOwner,
        false,
      ),
    signIn: createMatrixSignIn({ fetch: matrixFetch, scheduler }),
    bot: serviceOf<Bot>(ctx, BOT),
  }
}

export async function apply(ctx: Context): Promise<void> {
  const { tables, scheduler, open, bot } = await openMatrixHost(ctx, MATRIX_DOMAIN, name)
  const channel = createMatrixChannel({
    open,
    tables,
    scheduler,
    now: Date.now,
    warn: (message) => ctx.logger.warn(message),
  })
  ctx.effect(() => bot.registerChannel(channel), "bot-matrix: channel")
}
