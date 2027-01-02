import {
  type ConnectorSettingValues,
  PERMISSIONS,
  type Permission,
  type ResolvedEntry,
  type TargetOverride,
} from "@loutres/dsh-connectors/contract"
import { CONNECTOR_EVENT_DELIVERIES, type ConnectorEventDelivery } from "../../../shared/inbox"
import {
  type BotSettingChange,
  type BotSettingJson,
  settingValueProblem,
} from "../../../shared/settings"
import { ENABLED_KEY, EVENTS_KEY, fieldShape, TOOL_KEY_PREFIX } from "./connector-entries"

export interface ConnectorChangePlan {
  readonly enabled?: boolean
  readonly settings: ConnectorSettingValues
  readonly permissions: Readonly<Record<string, Permission>>
  readonly events?: ConnectorEventDelivery
}

const isDelivery = (value: BotSettingJson): value is ConnectorEventDelivery =>
  typeof value === "string" && CONNECTOR_EVENT_DELIVERIES.includes(value as ConnectorEventDelivery)

const isPermission = (value: BotSettingJson): value is Permission =>
  typeof value === "string" && PERMISSIONS.includes(value as Permission)

export function planConnectorChanges(
  connector: string,
  item: ResolvedEntry,
  changes: readonly BotSettingChange[],
): ConnectorChangePlan {
  let enabled: boolean | undefined
  let events: ConnectorEventDelivery | undefined
  const settings: Record<string, string | number | boolean> = {}
  const permissions: Record<string, Permission> = {}
  const fields = item.details?.settings ?? []
  const tools = item.details?.tools ?? []
  for (const { key, value } of changes) {
    const field = fields.find((known) => known.key === key)
    const tool = key.startsWith(TOOL_KEY_PREFIX)
      ? tools.find((known) => known.name === key.slice(TOOL_KEY_PREFIX.length))
      : undefined
    if (key === ENABLED_KEY) {
      if (typeof value !== "boolean") throw new Error(`"${ENABLED_KEY}" must be true or false`)
      enabled = value === item.switch.on ? undefined : value
    } else if (key === EVENTS_KEY && item.events !== undefined) {
      if (!isDelivery(value)) {
        throw new Error(`"${EVENTS_KEY}" must be one of ${CONNECTOR_EVENT_DELIVERIES.join(", ")}`)
      }
      events = value
    } else if (tool !== undefined) {
      if (!isPermission(value)) throw new Error(`"${key}" must be one of ${PERMISSIONS.join(", ")}`)
      permissions[tool.name] = value
    } else if (field !== undefined) {
      const shape = fieldShape(field)
      if (shape === undefined) throw new Error(`"${key}" cannot be changed here`)
      const problem = settingValueProblem(shape, value)
      if (problem !== undefined) throw new Error(`"${key}" ${problem}`)
      settings[key] = value as string | number | boolean
    } else {
      throw new Error(`"${key}" is not a setting of connector "${connector}" here`)
    }
  }
  return {
    ...(enabled === undefined ? {} : { enabled }),
    settings,
    permissions,
    ...(events === undefined ? {} : { events }),
  }
}

export function overrideChanged(plan: ConnectorChangePlan): boolean {
  return (
    plan.enabled !== undefined ||
    Object.keys(plan.settings).length > 0 ||
    Object.keys(plan.permissions).length > 0
  )
}

export function nextOverride(
  current: TargetOverride | undefined,
  plan: ConnectorChangePlan,
): TargetOverride {
  const base = current ?? {}
  const permissions = { ...(base.permissions ?? {}) }
  for (const [tool, permission] of Object.entries(plan.permissions)) {
    permissions[tool] = { ...(permissions[tool] ?? {}), permission }
  }
  return {
    ...base,
    ...(plan.enabled === undefined ? {} : { enabled: plan.enabled }),
    ...(Object.keys(plan.settings).length === 0
      ? {}
      : { settings: { ...(base.settings ?? {}), ...plan.settings } }),
    ...(Object.keys(plan.permissions).length === 0 ? {} : { permissions }),
  }
}
