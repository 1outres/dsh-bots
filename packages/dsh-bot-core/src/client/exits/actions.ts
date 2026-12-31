import type { BotExitsView } from "../../shared/exits"
import type { FrameConfirmation } from "../settings-frame/flow"
import type { Translate } from "../types"
import type { ExitsClient } from "./client"
import { choiceOf, type RouteChoice, routeOf, routeOfChoice, sharersOf } from "./model"

export interface RouteAction {
  readonly t: Translate
  readonly view: BotExitsView
  readonly bot: { readonly id: string; readonly name: string }
  readonly exits: Pick<ExitsClient, "setRoute">
  confirm(request: FrameConfirmation): Promise<boolean>
}

export function switchText(
  t: Translate,
  view: BotExitsView,
  botId: string,
  choice: RouteChoice,
): string {
  const route = routeOfChoice(choice)
  if (route.kind === "direct") return t("exits.switch.direct")
  const sharers = sharersOf(view, route.exitId, botId)
  return [
    t("exits.switch.exit"),
    t("exits.limits"),
    ...(sharers.length === 0 ? [] : [t("exits.shared", { bots: sharers.join(", ") })]),
  ].join(" ")
}

export async function changeRoute(action: RouteAction, choice: RouteChoice): Promise<void> {
  const { t, view, bot, exits, confirm } = action
  const confirmed = await confirm({
    title: t("exits.switch.title", { bot: bot.name }),
    description: switchText(t, view, bot.id, choice),
    confirm: t("exits.switch.accept"),
    tone: "danger",
  })
  if (confirmed) await exits.setRoute(bot.id, routeOfChoice(choice))
}

export async function recheckRoute(action: RouteAction): Promise<void> {
  const { t, view, bot, exits, confirm } = action
  const route = routeOf(view, bot.id)?.route ?? null
  if (route === null) throw new Error("the bot has no route to check")
  const confirmed = await confirm({
    title: t("exits.recheck.title", { bot: bot.name }),
    description: t(`exits.recheck.${route.kind}`),
    confirm: t("exits.recheck"),
    tone: "danger",
  })
  if (confirmed) await exits.setRoute(bot.id, routeOfChoice(choiceOf(route)))
}
