import type { BotCreationOffer } from "../../shared/bots"
import type { BotChannelDefault } from "../../shared/channels"
import { CONNECTION_SIGN_IN_SLOT } from "../accounts/sign-in-slot"
import type { CreateBotFace } from "../CreateBotDialog"
import type { CreationSources } from "../creation/use-creation-form"
import { SLOT } from "../dsh/slots"
import type { GlobalSettingsTarget } from "../global-settings/flow"
import { lazyOn } from "../lazy"
import { createStore, type Store } from "../observable"
import type { RemoteMount } from "../remote"
import type { SettingsTarget } from "../settings/flow"
import type { ClientContext } from "../types"
import type { BotActions } from "./bots-face"
import { NAMESPACE } from "./plugin"

const LazyCreateBotDialog = lazyOn(
  () => import("../CreateBotDialog").then((module) => module.CreateBotDialog),
  (props) => props.createDialog,
  (open) => open,
)

export interface DialogStores {
  readonly createDialog: Store<boolean>
  readonly settings: Store<SettingsTarget | null>
  readonly globalSettings: Store<GlobalSettingsTarget | null>
}

export function createDialogStores(): DialogStores {
  return {
    createDialog: createStore(false),
    settings: createStore<SettingsTarget | null>(null),
    globalSettings: createStore<GlobalSettingsTarget | null>(null),
  }
}

export function overlay(
  ctx: ClientContext,
  id: string,
  inject: () => object,
  component: Parameters<ClientContext["slots"]["register"]>[1],
  children?: Readonly<Record<string, { readonly kind: "keyed"; readonly scope: "root" }>>,
): void {
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT.shellOverlay, () =>
        ctx.slots.register(
          {
            name: SLOT.shellOverlay,
            id,
            locale: NAMESPACE,
            inject,
            ...(children === undefined ? {} : { children }),
          },
          component,
        ),
      ),
    `bot-core: ${id} overlay`,
  )
}

export const SIGN_IN_CHILDREN = {
  [CONNECTION_SIGN_IN_SLOT]: { kind: "keyed", scope: "root" },
} as const

export async function creationOptions(mount: Promise<RemoteMount>): Promise<BotCreationOffer> {
  const mounted = await mount
  if (mounted.status === "failed") throw new Error(mounted.error)
  const result = await mounted.remote.bots.creationOptions()
  if (!result.ok) throw new Error(result.error.message ?? "request refused")
  return result.value
}

export async function channelDefaults(
  mount: Promise<RemoteMount>,
): Promise<readonly BotChannelDefault[]> {
  const mounted = await mount
  if (mounted.status === "failed") throw new Error(mounted.error)
  const result = await mounted.remote.botChannels.defaults()
  if (!result.ok) throw new Error(result.error.message ?? "request refused")
  return result.value
}

export function wireDialogs(
  ctx: ClientContext,
  sources: {
    readonly dialogs: DialogStores
    readonly actions: Pick<BotActions, "createBot">
    readonly creation: CreationSources
  },
): void {
  const { dialogs, actions, creation } = sources
  overlay(
    ctx,
    "bot-core.create",
    () =>
      ({
        createBot: actions.createBot,
        createDialog: dialogs.createDialog,
        ...creation,
        text: (value) => ctx.locale.resolveText({ ...value }),
      }) satisfies CreateBotFace,
    LazyCreateBotDialog,
  )
}
