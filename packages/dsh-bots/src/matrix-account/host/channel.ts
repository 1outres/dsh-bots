import type { BotChannel } from "@loutres/dsh-bot-core"
import {
  createMatrixBridge,
  MATRIX_CAPABILITIES,
  type MatrixSignIn,
  type MatrixTables,
  type OpenMatrixApi,
  openAccountRecords,
  openCursorRecords,
  openHomeRecords,
  type Scheduler,
} from "../../matrix"
import { MATRIX_ACCOUNT_FIELDS } from "./fields"
import { accountIdentity } from "./identity"
import { createAccountSeats } from "./seats"
import { createAccountSessions } from "./sessions"
import { createAccountQueries } from "./settings"

export interface MatrixAccountChannelDeps {
  readonly open: OpenMatrixApi
  readonly signIn: MatrixSignIn
  readonly tables: MatrixTables
  readonly scheduler: Scheduler
  readonly signal: AbortSignal
  now(): number
  warn(message: string): void
}

export function createMatrixAccountChannel(
  deps: MatrixAccountChannelDeps,
): BotChannel<typeof MATRIX_ACCOUNT_FIELDS, readonly []> {
  const accounts = openAccountRecords(deps.tables, deps.now)
  const homes = openHomeRecords(deps.tables, deps.now)
  const cursors = openCursorRecords(deps.tables, deps.now)
  const sessions = createAccountSessions(deps)
  const seats = createAccountSeats()
  const queries = createAccountQueries({ sessions, seats, homes })
  return {
    id: "matrix-account",
    name: "Matrix (account)",
    description: {
      en: "Any Matrix account, on matrix.org or another homeserver: the bot signs in to it with a password or an access token and talks at one home, a direct chat with you or a room. Encrypted rooms are not supported.",
      ja: "matrix.org などにある任意の Matrix アカウント。ボットがパスワードかアクセストークンでログインし、1 つのホーム（あなたとのダイレクトチャットか部屋）で話します。暗号化された部屋には対応していません。",
    },
    guide:
      "https://github.com/1outres/dsh-bots/blob/main/packages/dsh-bots/rows/matrix-account/README.md#setup",
    fields: MATRIX_ACCOUNT_FIELDS,
    owners: "approvers",
    capabilities: MATRIX_CAPABILITIES,
    options: (request) => queries.options(request),
    check: (request) => queries.check(request),
    inspect: (request) => queries.inspect(request),
    formatHint: "Markdown renders, tables included; no raw HTML.",
    connect(link) {
      const identity = accountIdentity({
        sessions,
        seats,
        records: accounts,
        tables: deps.tables,
        account: link.settings,
        botId: link.bot.id,
      })
      const connection = createMatrixBridge({
        link,
        identity,
        tables: deps.tables,
        accounts,
        homes,
        cursors,
        scheduler: deps.scheduler,
        warn: deps.warn,
      })
      return {
        receive: (output) => connection.receive(output),
        async close() {
          try {
            await connection.close()
          } finally {
            identity.release()
          }
        },
      }
    },
  }
}
