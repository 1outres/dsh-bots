import {
  type ConnectorSettingField,
  type ConnectorSettingValue,
  PERMISSIONS,
  type Permission,
  type PicksSettingField,
  type ResolvedEntry,
  type ResolvedTool,
} from "@loutres/dsh-connectors/contract"
import type { BotChannelText } from "../../../shared/channels"
import { CONNECTOR_EVENT_DELIVERIES, type ConnectorEventDelivery } from "../../../shared/inbox"
import {
  type BotSettingEntry,
  type BotSettingValue,
  type BotSettingValueShape,
  settingValue,
} from "../../../shared/settings"

export const ENABLED_KEY = "enabled"
export const EVENTS_KEY = "events"
export const TOOL_KEY_PREFIX = "tool."

export const DELIVERY_LABEL = {
  off: { en: "Off", ja: "オフ" },
  notify: { en: "Tell the Main session", ja: "Main セッションに伝える" },
  queue: { en: "Keep for the bot to fetch", ja: "ボットが取りに来るまで保つ" },
} as const satisfies Readonly<Record<ConnectorEventDelivery, BotChannelText>>

const PERMISSION_LABEL: Readonly<Record<Permission, BotChannelText>> = {
  allow: { en: "Allow", ja: "許可" },
  ask: { en: "Ask", ja: "確認" },
  disallow: { en: "Disallow", ja: "禁止" },
}

export const PERMISSION_STRICTNESS: Readonly<Record<Permission, number>> = {
  allow: 0,
  ask: 1,
  disallow: 2,
}

export const DELIVERY_SHAPE: BotSettingValueShape = {
  kind: "choice",
  choices: CONNECTOR_EVENT_DELIVERIES.map((value) => ({ value, label: DELIVERY_LABEL[value] })),
}

const PERMISSION_SHAPE: BotSettingValueShape = {
  kind: "choice",
  choices: PERMISSIONS.map((value) => ({ value, label: PERMISSION_LABEL[value] })),
}

export function fieldShape(field: ConnectorSettingField): BotSettingValueShape | undefined {
  switch (field.kind) {
    case "toggle":
      return { kind: "toggle" }
    case "choice":
      return { kind: "choice", choices: field.options }
    case "integer":
      return { kind: "integer", min: field.min, max: field.max }
    case "text":
      return {
        kind: "text",
        maxLength: field.maxLength,
        ...(field.pattern === undefined ? {} : { pattern: field.pattern }),
      }
    case "picks":
      return undefined
  }
}

const japanese = (text: BotChannelText) => text.ja ?? text.en

function picksValue(
  field: PicksSettingField,
  { mode, level, picks }: PicksSettingField["default"],
): BotSettingValue {
  const withLevel = (name: BotChannelText, value: string): BotChannelText => {
    const label = field.levels.find((known) => known.value === value)?.label ?? { en: value }
    return {
      en: `${name.en} (${label.en})`,
      ja: `${japanese(name)}（${japanese(label)}）`,
    }
  }
  if (mode === "all") return { raw: "all", shown: withLevel(field.texts.all, level) }
  if (picks.length === 0) {
    return { raw: [], shown: { en: field.texts.none.en, ja: japanese(field.texts.none) } }
  }
  const shown = picks.map((pick) => withLevel({ en: pick.name ?? pick.id }, pick.level))
  return {
    raw: picks.map((pick) => pick.id),
    shown: {
      en: shown.map((text) => text.en).join(", "),
      ja: shown.map(japanese).join("、"),
    },
  }
}

function fieldValue(
  field: ConnectorSettingField,
  value: ConnectorSettingValue,
  accepts: BotSettingValueShape | undefined,
): BotSettingValue {
  if (field.kind === "picks" && typeof value === "object") return picksValue(field, value)
  if (typeof value === "object") throw new Error(`setting "${field.key}" has an unexpected value`)
  return settingValue(accepts, value)
}

export function enabledEntry(item: ResolvedEntry, name: BotChannelText): BotSettingEntry {
  return {
    key: ENABLED_KEY,
    label: { en: "On", ja: "オン" },
    agentNote: `Whether you can use ${name.en} (its tools${item.events === undefined ? "" : " and events"}).`,
    value: settingValue({ kind: "toggle" }, item.switch.on),
    accepts: { kind: "toggle" },
    change: "approve",
  }
}

export function fieldEntry(field: ConnectorSettingField, item: ResolvedEntry): BotSettingEntry {
  const accepts = fieldShape(field)
  return {
    key: field.key,
    label: field.label,
    ...(field.description === undefined ? {} : { description: field.description }),
    agentNote: field.agent.note,
    value: fieldValue(field, item.values.settings[field.key] ?? field.default, accepts),
    ...(accepts === undefined ? {} : { accepts }),
    change: field.agent.change,
  }
}

export function eventsEntry(
  name: BotChannelText,
  delivery: ConnectorEventDelivery,
): BotSettingEntry {
  return {
    key: EVENTS_KEY,
    label: { en: "Events", ja: "イベント" },
    agentNote: `How events of ${name.en} reach you: off, notify (each one reaches your Main session as a notice) or queue (they wait until you fetch them).`,
    value: settingValue(DELIVERY_SHAPE, delivery),
    accepts: DELIVERY_SHAPE,
    change: "approve",
  }
}

export function toolEntry(tool: ResolvedTool): BotSettingEntry {
  return {
    key: `${TOOL_KEY_PREFIX}${tool.name}`,
    label: { en: tool.name },
    agentNote: `Whether ${tool.name} runs at once (allow), waits for your owner's approval (ask) or is not offered to you (disallow).`,
    value: settingValue(PERMISSION_SHAPE, tool.permission),
    accepts: PERMISSION_SHAPE,
    change: {
      kind: "directional",
      strictness: PERMISSION_STRICTNESS,
      tighten: "free",
      loosen: "approve",
    },
  }
}
