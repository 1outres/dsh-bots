import { fill, type MatrixLocale, type Texts } from "../texts"

const TEXTS = {
  pending: {
    en: "⏳ Answer this question. It expires {expires}.",
    ja: "⏳ この問い合わせに答えてください。期限は{expires}です。",
  },
  how: {
    en: "React with a number, or reply to this message with `!answer <number>`.",
    ja: "番号のリアクションか、このメッセージへの `!answer <番号>` の返信で答えてください。",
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
  byHere: { en: "by {person} in Matrix", ja: "{person} が Matrix で" },
  byChannel: { en: "by {person} in {channel}", ja: "{channel} で {person} が" },
  gone: { en: "This question has ended.", ja: "この問い合わせは終わりました。" },
  notApprover: {
    en: "Only the bot's owners can answer this. They are listed under Owners in the bot's Matrix settings.",
    ja: "これに答えられるのはボットのオーナーだけです。オーナーはボットの Matrix の設定の「オーナー」に入っている人です。",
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
    en: "The bot is reconnecting to Matrix; try again in a moment.",
    ja: "ボットが Matrix に接続し直しています。少し待ってからもう一度試してください。",
  },
  whichCard: {
    en: "Reply to the question card with `!answer <number>`.",
    ja: "答える問い合わせのカードへ `!answer <番号>` と返信してください。",
  },
  badNumber: {
    en: "That number is not one of the choices.",
    ja: "その番号は選択肢にありません。",
  },
} as const satisfies Record<string, Texts>

export type InquiryTextKey = keyof typeof TEXTS

export const inquiryText = (
  key: InquiryTextKey,
  locale: MatrixLocale,
  params: Record<string, string | number> = {},
) => fill(TEXTS[key], locale, params)
