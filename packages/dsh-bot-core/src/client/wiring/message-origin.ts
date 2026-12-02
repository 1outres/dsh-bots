import { SLOT } from "../dsh/slots"
import {
  MessageOrigin,
  type MessageOriginFace,
  type MessageOriginOwner,
  messageBotOf,
} from "../message-origin"
import type { Observable } from "../observable"
import type { BotsState } from "../session-classification"
import type { ClientContext } from "../types"
import { NAMESPACE } from "./plugin"

export function wireMessageOrigin(ctx: ClientContext, bots: Observable<BotsState>): void {
  const face: MessageOriginFace = { bots }
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT.chatUserBefore, () =>
        ctx.slots.register(
          {
            name: SLOT.chatUserBefore,
            select: (owner: MessageOriginOwner) => messageBotOf(owner),
            locale: NAMESPACE,
            inject: () => face,
          },
          MessageOrigin,
        ),
      ),
    "bot-core: the bot above its messages in a chat",
  )
}
