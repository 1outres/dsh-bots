import type { RemoteMount } from "../remote"
import type { ClientContext } from "../types"
import { NAMESPACE } from "../wiring/plugin"
import { createInboxClient } from "./client"
import { type InboxEventsFace, InboxEventsSection } from "./TargetEventsSection"

const TARGET_SECTION_SLOT = "connectorHub.entry.targetSection"

export function wireInboxTarget(ctx: ClientContext, mount: Promise<RemoteMount>): void {
  const face: InboxEventsFace = { inbox: createInboxClient(mount) }
  ctx.effect(
    () =>
      ctx.slots.inject(TARGET_SECTION_SLOT, () =>
        ctx.slots.register(
          {
            name: TARGET_SECTION_SLOT,
            key: "bot",
            locale: NAMESPACE,
            inject: (): InboxEventsFace => face,
          },
          InboxEventsSection,
        ),
      ),
    "bot-core: connector event delivery of a bot",
  )
}
