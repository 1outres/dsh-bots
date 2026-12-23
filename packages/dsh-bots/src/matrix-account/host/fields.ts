import type { BotChannelField, BotChannelValuesOf } from "@loutres/dsh-bot-core"
import { MATRIX_FIELDS, MXID_PATTERN } from "../../matrix"

export const MATRIX_ACCOUNT_FIELDS = [
  {
    kind: "text",
    key: "user",
    label: { en: "Account", ja: "アカウント" },
    description: {
      en: "The user id of the Matrix account the bot signs in to, on any homeserver. Use an account made for the bot: the bot writes as this account, and never answers what this account itself writes.",
      ja: "ボットがログインする Matrix アカウントのユーザー ID（どの homeserver でも可）。ボット用に作ったアカウントを使ってください。ボットはこのアカウントとして書き込み、このアカウント自身の発言には答えません。",
    },
    required: true,
    maxLength: 255,
    pattern: MXID_PATTERN,
    placeholder: "@my-bot:matrix.org",
    agent: { note: "Your own Matrix account; set only by your owner.", change: "never" },
  },
  {
    kind: "secret",
    key: "password",
    label: { en: "Password", ja: "パスワード" },
    description: {
      en: "The account's password. Enter this or an access token. An account made with Google, Apple or another single sign-on has no password: use an access token.",
      ja: "アカウントのパスワード。これかアクセストークンのどちらかを入れます。Google や Apple などのシングルサインオンで作ったアカウントにはパスワードが無いので、アクセストークンを使ってください。",
    },
    required: false,
    maxLength: 512,
    agent: {
      note: "The password of your own Matrix account; set only by your owner, and you never see it.",
    },
  },
  {
    kind: "secret",
    key: "accessToken",
    label: {
      en: "Access token (instead of a password)",
      ja: "アクセストークン（パスワードの代わり）",
    },
    description: {
      en: "Used instead of the password when set. It stops working when the session it belongs to is signed out.",
      ja: "入れるとパスワードの代わりに使います。このトークンのセッションをログアウトすると使えなくなります。",
    },
    required: false,
    maxLength: 4096,
    agent: {
      note: "An access token of your own Matrix account; set only by your owner, and you never see it.",
    },
  },
  {
    kind: "text",
    key: "homeserver",
    label: { en: "Homeserver URL (optional)", ja: "homeserver の URL（省略可）" },
    description: {
      en: "The Client-Server API URL. Empty looks it up from the account's server name (.well-known). The password or token is sent to this server.",
      ja: "Client-Server API の URL。空欄ならアカウントのサーバー名から調べます（.well-known）。パスワードやトークンはこのサーバーに送られます。",
    },
    required: false,
    maxLength: 512,
    pattern: "https?://[^\\s/?#@]+(/[^\\s?#]*)?",
    placeholder: "https://matrix-client.matrix.org",
    agent: {
      note: "The homeserver of your Matrix account; set only by your owner.",
      change: "never",
    },
  },
  ...MATRIX_FIELDS,
] as const satisfies readonly BotChannelField[]

export type MatrixAccountSettings = BotChannelValuesOf<typeof MATRIX_ACCOUNT_FIELDS>
