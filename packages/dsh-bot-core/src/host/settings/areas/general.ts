import type { BotSettingsArea } from "../../../settings-contract"
import type { BotAvatar, BotCharacter } from "../../../shared/avatar"
import type { BotDeliveryMode, BotUpdateInput, BotView } from "../../../shared/bots"
import { BOT_DELIVERY_MODES, MAX_NAME_LENGTH, validateBusyDelivery } from "../../../shared/bots"
import type { BotChannelText } from "../../../shared/channels"
import {
  type BotSettingEntry,
  type BotSettingValueShape,
  settingValue,
} from "../../../shared/settings"
import { languageName } from "../../language"
import { APPLIED, BOT_SETTINGS_PLACE, changesByKey, placeIn, refused, unknownKey } from "./common"

export interface GeneralAreaDeps {
  bot(botId: string): BotView | undefined
  update(botId: string, input: BotUpdateInput): Promise<BotView>
}

const LABEL: BotChannelText = { en: "General", ja: "一般" }

const LANGUAGE_TAG = "[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*"

const NOT_SET: BotChannelText = { en: "Not set", ja: "未設定" }

const CHARACTER_NAMES: { readonly [C in BotCharacter]: BotChannelText } = {
  capsule: { en: "Robot", ja: "ロボット" },
  antenna: { en: "Antenna", ja: "アンテナ" },
  scanner: { en: "Scanner", ja: "スキャナー" },
  ears: { en: "Ears", ja: "イヤー" },
  kitty: { en: "Cat ears", ja: "ネコミミ" },
  twin: { en: "Twin antennas", ja: "ツインアンテナ" },
  monitor: { en: "Monitor", ja: "モニター" },
  sleepy: { en: "Sleepy", ja: "おねむ" },
}

const BUSY_DELIVERY_NAMES: { readonly [Mode in BotDeliveryMode]: BotChannelText } = {
  steer: { en: "Read in the current turn", ja: "今のターンで読む" },
  queue: { en: "Read after the current turn", ja: "今のターンの後で読む" },
}

const BUSY_DELIVERY_SHAPE: BotSettingValueShape = {
  kind: "choice",
  choices: BOT_DELIVERY_MODES.map((mode) => ({ value: mode, label: BUSY_DELIVERY_NAMES[mode] })),
}

function avatarShown(avatar: BotAvatar): BotChannelText {
  switch (avatar.kind) {
    case "character": {
      const name = CHARACTER_NAMES[avatar.character]
      return { en: `${name.en} (robot character)`, ja: `${name.ja}（ロボットのキャラクター）` }
    }
    case "initial":
      return { en: `${avatar.text} (initials)`, ja: `${avatar.text}（文字）` }
    case "image":
      return { en: "An image", ja: "画像" }
  }
}

function entriesOf(bot: BotView): readonly BotSettingEntry[] {
  return [
    {
      key: "name",
      label: { en: "Name", ja: "名前" },
      agentNote:
        "Your name: what people and the Web UI call you; your Main session's title follows it.",
      value: settingValue(undefined, bot.name),
      accepts: { kind: "text", maxLength: MAX_NAME_LENGTH },
      change: "approve",
    },
    {
      key: "avatar",
      label: { en: "Avatar", ja: "アバター" },
      agentNote: "The picture beside your name in the Web UI.",
      value: { raw: bot.avatar.kind, shown: avatarShown(bot.avatar) },
      change: "never",
    },
    {
      key: "language",
      label: { en: "Language", ja: "言語" },
      agentNote:
        "Your owner's language: the Web UI names and places in bot_settings follow it, and so do your greetings; you still reply in the language each person writes in.",
      value:
        bot.language === undefined
          ? { raw: "", shown: NOT_SET }
          : { raw: bot.language, shown: { en: `${languageName(bot.language)} (${bot.language})` } },
      accepts: { kind: "text", maxLength: 35, pattern: LANGUAGE_TAG },
      change: "free",
    },
    {
      key: "timezone",
      label: { en: "Time zone", ja: "タイムゾーン" },
      agentNote:
        "Your time zone (IANA, such as Asia/Tokyo): the times of your schedule jobs, daily notes and the daily new Main session follow it.",
      value: settingValue(undefined, bot.timezone),
      accepts: { kind: "text", maxLength: 64 },
      change: "free",
    },
    {
      key: "busyDelivery",
      label: { en: "Messages while busy", ja: "実行中に届いたメッセージ" },
      agentNote:
        "What happens to a person's message (from a channel or the Web UI) that comes while your Main session is running a turn: steer gives it to you in that turn at the next step; queue keeps it until the turn ends and then starts a new turn with it.",
      value: settingValue(BUSY_DELIVERY_SHAPE, bot.busyDelivery),
      accepts: BUSY_DELIVERY_SHAPE,
      change: "approve",
    },
  ]
}

export function createGeneralArea(deps: GeneralAreaDeps): BotSettingsArea {
  const requireBot = (botId: string) => {
    const bot = deps.bot(botId)
    if (bot === undefined) throw new Error(`bot "${botId}" does not exist`)
    return bot
  }
  return {
    id: "general",
    label: LABEL,
    location: placeIn(BOT_SETTINGS_PLACE, LABEL),
    entries: async (botId) => entriesOf(requireBot(botId)),
    implied: () => [],
    async apply(botId, changes) {
      const unknown = unknownKey(changes, ["name", "language", "timezone", "busyDelivery"])
      if (unknown !== undefined) return unknown
      const edits = changesByKey(changes)
      const text = (key: string) => {
        const value = edits.get(key)
        return typeof value === "string" ? value : undefined
      }
      const name = text("name")
      const language = text("language")
      const timezone = text("timezone")
      const delivery = text("busyDelivery")
      try {
        const busyDelivery = delivery === undefined ? undefined : validateBusyDelivery(delivery)
        await deps.update(botId, {
          ...(name === undefined ? {} : { name }),
          ...(language === undefined ? {} : { language }),
          ...(timezone === undefined ? {} : { timezone }),
          ...(busyDelivery === undefined ? {} : { busyDelivery }),
        })
        return APPLIED
      } catch (error) {
        return refused(error)
      }
    },
  }
}
