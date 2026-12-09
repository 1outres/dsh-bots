import type {
  BotCredentialConnectionProvider,
  ConnectorText,
  CredentialVerification,
} from "@1outres/dsh-bot-core"
import { identityOf, type OutlineAccess, subjectOf } from "./access"
import { createOutlineApi } from "./outline/api"
import { createOutlineClient } from "./outline/client"
import { createDownloads, type DownloadFetch } from "./outline/downloads"
import { OutlineError, type OutlineFailure } from "./outline/failure"
import { createUploads, type UploadFetch } from "./outline/uploads"

export const OUTLINE_PROVIDER = "outline"

export const OUTLINE_GUIDE =
  "https://github.com/1outres/dsh-bots/blob/main/docs/outline-connector-setup.md"

export interface OutlineProviderDeps {
  readonly fetchUpload: UploadFetch
  readonly fetchDownload: DownloadFetch
  deadline(ms: number): AbortSignal
}

const AUTH_INFO_PATH = "/api/auth.info"

function forwardedBase(location: string | undefined): string | undefined {
  if (location === undefined) return undefined
  return location.endsWith(AUTH_INFO_PATH) ? location.slice(0, -AUTH_INFO_PATH.length) : location
}

export function refusalOf(failure: OutlineFailure): ConnectorText {
  switch (failure.kind) {
    case "rejected":
      return {
        en: `Outline did not accept the key: ${failure.message}.`,
        ja: `Outline がキーを受け付けませんでした（${failure.message}）。`,
      }
    case "denied":
      return failure.error === "authorization_error"
        ? {
            en: "The key has no auth:read (or read) scope, so Outline does not say whose key it is.",
            ja: "キーに auth:read（または read）のスコープがないため、Outline がだれのキーかを教えてくれません。",
          }
        : {
            en: `Outline refused the key: ${failure.message}.`,
            ja: `Outline がキーを断りました（${failure.message}）。`,
          }
    case "redirected": {
      const base = forwardedBase(failure.location)
      return base === undefined
        ? {
            en: `This URL forwards to another address (HTTP ${failure.status}). Enter the address Outline is at.`,
            ja: `このURLは別のアドレスに転送されます（HTTP ${failure.status}）。Outline のあるアドレスを入れてください。`,
          }
        : {
            en: `This URL forwards to ${base}. Enter that URL instead.`,
            ja: `このURLは ${base} に転送されます。転送先のURLを入れてください。`,
          }
    }
    case "unreadable":
      return {
        en: `This URL did not answer like Outline (HTTP ${failure.status}). Check the URL.`,
        ja: `このURLは Outline の応答を返しませんでした（HTTP ${failure.status}）。URLを確かめてください。`,
      }
    case "unexpected":
      return {
        en: "This URL did not answer like Outline. Check the URL.",
        ja: "このURLは Outline の応答を返しませんでした。URLを確かめてください。",
      }
    case "conflict":
      return {
        en: "Outline could not check the key (HTTP 409). Try again.",
        ja: "Outline がキーを確かめられませんでした（HTTP 409）。もう一度試してください。",
      }
    case "limited":
      return {
        en: `Outline is busy: ${failure.message}. Try again later.`,
        ja: `Outline が混んでいます（${failure.message}）。少し待ってから試してください。`,
      }
    case "failed":
      return {
        en: `Outline could not check the key: ${failure.message} (${failure.error}).`,
        ja: `Outline がキーを確かめられませんでした（${failure.message}、${failure.error}）。`,
      }
    case "too-large":
      return {
        en: "This URL answered with too much data for Outline. Check the URL.",
        ja: "このURLの応答が Outline のものとしては大きすぎます。URLを確かめてください。",
      }
  }
}

export function outlineProvider(
  deps: OutlineProviderDeps,
): BotCredentialConnectionProvider<OutlineAccess> {
  return {
    kind: "credential",
    id: OUTLINE_PROVIDER,
    name: "Outline",
    guide: OUTLINE_GUIDE,
    server: {
      kind: "asked",
      label: { en: "Outline URL", ja: "Outline の URL" },
      help: {
        en: "The address you open Outline at, without /api.",
        ja: "Outline を開くときのアドレスです。/api は付けません。",
      },
      example: "https://wiki.example.com",
    },
    fields: [
      {
        key: "api-key",
        kind: "secret",
        label: { en: "API key", ja: "API キー" },
        help: {
          en: "Make it in Outline: Settings → API. Give it the read and write scopes.",
          ja: "Outline の「設定 → API」で作ります。スコープは read と write を付けます。",
        },
        pattern: "^(ol_api_)?\\w{38}$",
        maxLength: 45,
      },
    ],
    http: { secret: "api-key", authorization: { kind: "bearer" }, rejected: [401] },
    async verify(check, signal): Promise<CredentialVerification> {
      const client = createOutlineClient(createOutlineApi(check.http))
      try {
        const { user, team } = await client.authInfo(signal)
        return {
          ok: true,
          account: {
            subject: subjectOf({ teamId: team.id, userId: user.id }),
            ...(user.name === "" ? {} : { displayName: user.name }),
            ...(user.email === undefined || user.email === null || user.email === ""
              ? {}
              : { email: user.email }),
          },
          ...(user.name === "" ? {} : { label: user.name }),
        }
      } catch (error) {
        if (error instanceof OutlineError) return { ok: false, reason: refusalOf(error.failure) }
        throw error
      }
    },
    open(opened) {
      return {
        server: opened.server,
        me: identityOf(opened.info.account.subject),
        client: createOutlineClient(createOutlineApi(opened.http)),
        uploads: createUploads({
          server: opened.server,
          fetch: deps.fetchUpload,
          deadline: (ms) => deps.deadline(ms),
        }),
        downloads: createDownloads({
          server: opened.server,
          fetch: deps.fetchDownload,
          deadline: (ms) => deps.deadline(ms),
        }),
      }
    },
  }
}
