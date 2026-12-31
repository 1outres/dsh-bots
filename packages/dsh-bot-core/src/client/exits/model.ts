import type {
  BotExitsView,
  BotRoute,
  BotRouteView,
  ExitStateView,
  ExitSupport,
  ExitView,
} from "../../shared/exits"
import type { FeedState } from "../remote-feed"
import type { SettingsBadge } from "../settings-frame/sections"
import type { Translate } from "../types"
import type { Choice, PillTone } from "../ui"
import type { RowDetailProps, RowTone } from "../ui/Row"

export type RouteChoice = "none" | "direct" | `exit:${string}`

const EXIT = "exit:"

export const messageOf = (cause: unknown) =>
  cause instanceof Error ? cause.message : String(cause)

export const EXIT_TONE: Readonly<Record<ExitStateView["kind"], PillTone>> = {
  absent: "idle",
  checking: "busy",
  up: "success",
  down: "warning",
  quarantined: "danger",
}

export const detailOf = (detail: string | undefined, detailTone?: RowTone): RowDetailProps =>
  detail === undefined ? {} : detailTone === undefined ? { detail } : { detail, detailTone }

export const routeOf = (view: BotExitsView, botId: string): BotRouteView | undefined =>
  view.routes.find((route) => route.botId === botId)

export const exitOf = (view: BotExitsView, exitId: string): ExitView | undefined =>
  view.exits.find((exit) => exit.id === exitId)

export const choiceOf = (route: BotRoute | null): RouteChoice =>
  route === null ? "none" : route.kind === "direct" ? "direct" : `exit:${route.exitId}`

export function routeOfChoice(choice: RouteChoice): BotRoute {
  if (choice === "none") throw new Error("no route is chosen")
  return choice === "direct"
    ? { kind: "direct" }
    : { kind: "exit", exitId: choice.slice(EXIT.length) }
}

export function roomIn(
  view: BotExitsView,
  exitId: string,
  botId: string,
): "yes" | "full" | "no-network" {
  const { support } = view
  if (support.kind !== "ready") return "yes"
  const route = routeOf(view, botId)?.route
  if (route?.kind === "exit" && route.exitId === exitId) return "yes"
  const phones = exitOf(view, exitId)?.phones.length ?? 0
  if (exitUsers(view, exitId).length + phones >= support.botsPerExit) return "full"
  return support.networks.free === 0 ? "no-network" : "yes"
}

export function devicesOf(view: BotExitsView): number {
  const keys = view.exits.flatMap(({ publicKey, keyChange, id, retired }) => [
    `${id} ${publicKey}`,
    ...(keyChange === null || keyChange.publicKey === publicKey
      ? []
      : [`${id} ${keyChange.publicKey}`]),
    ...retired.map((key) => `${id} ${key.publicKey}`),
  ])
  return keys.length
}

export function routeChoices(
  t: Translate,
  view: BotExitsView,
  botId: string,
): readonly Choice<RouteChoice>[] {
  const missing = (routeOf(view, botId)?.route ?? null) === null
  return [
    ...(missing ? [{ value: "none" as const, label: t("exits.route.none"), disabled: true }] : []),
    { value: "direct", label: t("exits.route.direct") },
    ...view.exits.map((exit) => {
      const room = roomIn(view, exit.id, botId)
      const label =
        exit.state.kind === "quarantined"
          ? t("exits.route.stoppedExit", { exit: exit.label })
          : room === "full"
            ? t("exits.route.fullExit", { exit: exit.label })
            : exit.label
      return {
        value: `exit:${exit.id}` as const,
        label,
        disabled:
          exit.state.kind === "quarantined" || view.support.kind !== "ready" || room !== "yes",
      }
    }),
  ]
}

export const exitUsers = (view: BotExitsView, exitId: string): readonly string[] =>
  view.routes.flatMap(({ name, route }) =>
    route?.kind === "exit" && route.exitId === exitId ? [name] : [],
  )

export const sharersOf = (view: BotExitsView, exitId: string, botId: string): readonly string[] =>
  exitUsers({ ...view, routes: view.routes.filter((route) => route.botId !== botId) }, exitId)

export const gatewayImageUsable = (support: ExitSupport): boolean =>
  support.kind === "ready" && (support.image === "ready" || support.image === "downloadable")

export function supportText(t: Translate, support: ExitSupport): string | undefined {
  switch (support.kind) {
    case "ready":
      return undefined
    case "unsupported":
      return t("exits.support.unsupported")
    case "no-environment":
      return t("exits.support.none")
    case "unavailable":
      return t("exits.support.unavailable", { reason: support.reason })
  }
}

export function exitsBadge(state: FeedState<BotExitsView>): SettingsBadge | null {
  const leaking =
    state.status === "ready" && state.value.exits.some((exit) => exit.state.kind === "quarantined")
  return leaking ? { tone: "danger", label: (t) => t("exits.badge.quarantined") } : null
}
