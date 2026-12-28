import type { DiscordLocale } from "../texts"

type Texts = { readonly [Locale in DiscordLocale]: string }

const TEXTS = {
  pending: {
    en: "⏳ Answer this question. It expires {expires}.",
    ja: "⏳ この問い合わせに答えてください。期限は{expires}です。",
  },
  answered: { en: "✅ {choice} {who}.", ja: "✅ {who}{choice}。" },
  answeredDeny: { en: "🚫 {choice} {who}.", ja: "🚫 {who}{choice}。" },
  expired: {
    en: "⌛ Nobody answered; this question ended.",
    ja: "⌛ 誰も答えなかったため、この問い合わせは終わりました。",
  },
  withdrawn: {
    en: "⏹️ The bot withdrew this question.",
    ja: "⏹️ ボットがこの問い合わせを取り下げました。",
  },
  byWeb: { en: "in the Web UI", ja: "Web UI で" },
  byHere: { en: "by <@{person}> in Discord", ja: "<@{person}> が Discord で" },
  byChannel: { en: "by {person} in {channel}", ja: "{channel} で {person} が" },
  gone: { en: "This question has ended.", ja: "この問い合わせは終わりました。" },
  notApprover: {
    en: "Only the bot's owners can answer. They are listed under Owners in the bot's Discord settings.",
    ja: "答えられるのはこのボットのオーナーだけです。オーナーはボットの Discord の設定の「オーナー」に入っている人です。",
  },
  unknownChoice: {
    en: "That answer is not one of the choices.",
    ja: "その答えは選択肢にありません。",
  },
  noOwner: {
    en: "The plugin that asked this question is not running, so the answer cannot be used now.",
    ja: "この問い合わせをしたプラグインが動いていないため、今は答えられません。",
  },
  closing: {
    en: "The bot is reconnecting to Discord; try again in a moment.",
    ja: "ボットが Discord に接続し直しています。少し待ってからもう一度押してください。",
  },
} as const satisfies Record<string, Texts>

export type InquiryTextKey = keyof typeof TEXTS

export function inquiryText(
  key: InquiryTextKey,
  locale: DiscordLocale,
  params: Record<string, string | number> = {},
): string {
  return TEXTS[key][locale].replace(/\{(\w+)\}/g, (match, name: string) =>
    params[name] === undefined ? match : String(params[name]),
  )
}
