import type { ConnectionSignInSlot } from "@loutres/dsh-bot-core"
import { PROTON_PROVIDER } from "../shared/proton"
import type { ClientContext } from "./dsh"
import { en, ja } from "./i18n"
import { ProtonSignIn } from "./ProtonSignIn"

export const inject = ["slots", "locale"]

export const NAMESPACE = "bot-connector-proton"
const SLOT: ConnectionSignInSlot = "bot-core.connection.sign-in"

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, { en, ja }), "proton: dictionaries")
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT, () =>
        ctx.slots.register({ name: SLOT, key: PROTON_PROVIDER, locale: NAMESPACE }, ProtonSignIn),
      ),
    "proton: sign-in screen",
  )
}
