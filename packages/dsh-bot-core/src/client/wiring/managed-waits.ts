import type { BotManagedSessionsSnapshot } from "../../shared/managed-sessions"
import type { PendingInteraction } from "../dsh/session"
import { SLOT } from "../dsh/slots"
import type { MainBinding } from "../main-session"
import { ManagedWaitCard } from "../managed-waits/card"
import { ManagedWaitDock } from "../managed-waits/dock"
import {
  createManagedWaitFace,
  MANAGED_WAIT_CARD_SLOT,
  type ManagedWaitFace,
} from "../managed-waits/face"
import { holdManagedWaitSession } from "../managed-waits/session"
import { createStore, derive, type Observable } from "../observable"
import type { BotsState, RegistrationStatus } from "../session-classification"
import { createSlotRegistration } from "../slot-registration"
import type { ClientContext } from "../types"
import { showsCurrentMain } from "./main-composer"
import { NAMESPACE } from "./plugin"

export const MANAGED_WAIT_DOCK_ID = "managed-waits"

export const MANAGED_WAIT_DOCK_ORDER = 30

export interface ManagedWaitWiringSources {
  readonly bots: Observable<BotsState>
  readonly binding: Observable<MainBinding>
  readonly managed: Observable<BotManagedSessionsSnapshot>
  readonly pending: Observable<ReadonlyMap<string, PendingInteraction>>
}

export interface ManagedWaitsWiring {
  readonly face: ManagedWaitFace
  readonly status: Observable<RegistrationStatus>
}

export function wireManagedWaits(
  ctx: ClientContext,
  sources: ManagedWaitWiringSources,
): ManagedWaitsWiring {
  const face = createManagedWaitFace({
    bots: sources.bots,
    binding: sources.binding,
    managed: sources.managed,
    pending: sources.pending,
    sessions: ctx.sessions.list,
    holdSession: (sessionId) => holdManagedWaitSession(ctx.sessions, sessionId),
    openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
    openWorkspace: (workspaceId, adopt) => ctx.uiWorkspace.openWorkspace(workspaceId, adopt),
  })
  const wanted = derive([sources.binding, sources.bots], showsCurrentMain)
  const status = createStore<RegistrationStatus>({ state: "idle" })
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT.inputDock, () => {
        const registration = createSlotRegistration({
          wanted,
          label: `bot managed waits ${SLOT.inputDock}`,
          register: (priority) =>
            ctx.slots.register(
              {
                name: SLOT.inputDock,
                id: MANAGED_WAIT_DOCK_ID,
                order: MANAGED_WAIT_DOCK_ORDER,
                priority,
                locale: NAMESPACE,
                inject: () => face,
              },
              ManagedWaitDock,
            ),
        })
        const report = () => status.set(registration.getSnapshot())
        report()
        const off = registration.subscribe(report)
        return () => {
          registration.dispose()
          report()
          off()
        }
      }),
    `bot-core: bot managed waits ${SLOT.inputDock}`,
  )
  ctx.effect(
    () =>
      ctx.slots.inject(MANAGED_WAIT_CARD_SLOT, () =>
        ctx.slots.register(
          {
            name: MANAGED_WAIT_CARD_SLOT,
            inject: () => ({ openWorkspace: face.openWorkspace }),
          },
          ManagedWaitCard,
        ),
      ),
    "bot-core: managed wait card",
  )
  return { face, status }
}
