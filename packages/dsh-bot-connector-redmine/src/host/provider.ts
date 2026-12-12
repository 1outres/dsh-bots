import type {
  BotCredentialConnectionProvider,
  ConnectorText,
  CredentialVerification,
} from "@loutres/dsh-bot-core"
import { identityOf, type RedmineAccess, subjectOf } from "./access"
import { createRedmineApi } from "./redmine/api"
import { createRedmineClient } from "./redmine/client"
import { RedmineError, type RedmineFailure } from "./redmine/failure"

export const REDMINE_PROVIDER = "redmine"

export const REDMINE_GUIDE =
  "https://github.com/1outres/dsh-bots/blob/main/docs/redmine-connector-setup.md"

const CURRENT_USER_PATH = "/users/current.json"

interface RedirectTarget {
  readonly address: string
  readonly atRoot: boolean
}

function redirectTargetOf(
  location: string | undefined,
  server: string,
): RedirectTarget | undefined {
  if (location === undefined) return undefined
  const base = server.replace(/\/+$/, "")
  let target: URL
  try {
    target = new URL(location, `${base}/`)
  } catch {
    return undefined
  }
  const path = target.pathname.endsWith(CURRENT_USER_PATH)
    ? target.pathname.slice(0, -CURRENT_USER_PATH.length)
    : target.pathname
  const rootPath = new URL(base).pathname.replace(/\/+$/, "")
  const moved = path.replace(/\/+$/, "")
  return {
    address: moved === "" ? target.origin : `${target.origin}${moved}`,
    atRoot: moved === "" || moved === rootPath,
  }
}

export function refusalOf(failure: RedmineFailure, server: string): ConnectorText {
  switch (failure.kind) {
    case "rejected":
      return {
        en: "Redmine did not accept the key. It may be wrong, reset or deleted: copy it again from My account → API access key.",
        ja: "Redmine がキーを受け付けませんでした。キーが間違っているか、リセットまたは削除された可能性があります。「個人設定 → API アクセスキー」からもう一度コピーしてください。",
      }
    case "forbidden":
      return {
        en: "The REST API may be off, or this account cannot use it. Ask a Redmine administrator to turn on Administration → Settings → API → Enable REST web service.",
        ja: "REST API が無効か、このアカウントが使えません。Redmine の管理者に『管理 → 設定 → API → REST による Web サービスを有効にする』を頼んでください。",
      }
    case "redirected": {
      const target = redirectTargetOf(failure.location, server)
      if (target === undefined) {
        return {
          en: `This URL forwards to another address (HTTP ${failure.status}). Enter the address Redmine is at.`,
          ja: `このURLは別のアドレスに転送されます（HTTP ${failure.status}）。Redmine のあるアドレスを入れてください。`,
        }
      }
      return target.atRoot
        ? {
            en: `This URL forwards to ${target.address}. Enter that URL instead.`,
            ja: `このURLは ${target.address} に転送されます。転送先のURLを入れてください。`,
          }
        : {
            en: `Redmine sent this request to ${target.address}. That is usually a sign-in page: check that the URL is the Redmine root, and turn on the REST API.`,
            ja: `Redmine はこの要求を ${target.address} に送りました。ふつうはサインインのページです。URL が Redmine のルートか確かめ、REST API を有効にしてください。`,
          }
    }
    case "too-large":
      return {
        en: "This URL answered with too much data for Redmine. Check the URL.",
        ja: "このURLの応答が Redmine のものとしては大きすぎます。URLを確かめてください。",
      }
    case "limited":
      return {
        en: "Redmine is busy now. Try again later.",
        ja: "Redmine が混んでいます。少し待ってから試してください。",
      }
    case "unreadable":
    case "unexpected":
    case "not-found":
      return {
        en: "This URL did not answer like Redmine.",
        ja: "このURLは Redmine の応答を返しませんでした。",
      }
    case "invalid":
    case "conflict":
    case "failed":
      return {
        en: `Redmine could not check the key (HTTP ${failure.status}). Try again later.`,
        ja: `Redmine がキーを確かめられませんでした（HTTP ${failure.status}）。少し待ってから試してください。`,
      }
  }
}

export function redmineProvider(): BotCredentialConnectionProvider<RedmineAccess> {
  return {
    kind: "credential",
    id: REDMINE_PROVIDER,
    name: "Redmine",
    guide: REDMINE_GUIDE,
    server: {
      kind: "asked",
      label: { en: "Redmine URL", ja: "Redmine の URL" },
      help: {
        en: "The address you open Redmine at, also under a subdirectory; do not add .json.",
        ja: "Redmine を開くときのアドレスです。サブディレクトリもそのまま入れます。.json は付けません。",
      },
      example: "https://redmine.example.com",
    },
    fields: [
      {
        key: "api-key",
        kind: "secret",
        label: { en: "API key", ja: "API キー" },
        help: {
          en: "Find it in Redmine: My account → API access key. Use a user made for the bot, not an administrator.",
          ja: "Redmine の「個人設定 → API アクセスキー」で見られます。管理者ではなく、ボット用に作ったユーザを使ってください。",
        },
        pattern: "^[0-9a-f]{40}$",
        maxLength: 40,
      },
    ],
    http: {
      secret: "api-key",
      authorization: { kind: "header", name: "X-Redmine-API-Key" },
      rejected: [401],
    },
    async verify(check, signal): Promise<CredentialVerification> {
      const client = createRedmineClient(createRedmineApi(check.http))
      try {
        const user = await client.currentUser(signal)
        const displayName = `${user.firstname} ${user.lastname}`.trim()
        return {
          ok: true,
          account: {
            subject: subjectOf(user.id),
            ...(displayName === "" ? {} : { displayName }),
            ...(user.mail === undefined || user.mail === "" ? {} : { email: user.mail }),
          },
          ...(displayName === "" ? {} : { label: displayName }),
        }
      } catch (error) {
        if (error instanceof RedmineError) {
          return { ok: false, reason: refusalOf(error.failure, check.server) }
        }
        throw error
      }
    },
    open(opened) {
      return {
        server: opened.server,
        me: identityOf(opened.info.account.subject),
        client: createRedmineClient(createRedmineApi(opened.http)),
      }
    },
  }
}
