import { SLOT } from "../dsh/slots"
import type { MainBinding } from "../main-session"
import { createStore, derive, type Observable } from "../observable"
import type { BotsState, RegistrationStatus } from "../session-classification"
import { createSlotRegistration } from "../slot-registration"
import type { ClientContext } from "../types"
import { showsCurrentMain } from "./main-composer"

export const QUEUE_DOCK_ENTRY_ID = "queue"

export const QUEUE_DOCK_ORDER = 20

export interface QueueDockSources {
  readonly bots: Observable<BotsState>
  readonly binding: Observable<MainBinding>
}

function HiddenQueueDock() {
  return null
}

export function wireQueueDock(
  ctx: ClientContext,
  sources: QueueDockSources,
): Observable<RegistrationStatus> {
  const wanted = derive([sources.binding, sources.bots], showsCurrentMain)
  const status = createStore<RegistrationStatus>({ state: "idle" })
  ctx.effect(
    () =>
      ctx.slots.inject(SLOT.inputDock, () => {
        const registration = createSlotRegistration({
          wanted,
          label: `bot Main ${SLOT.inputDock}`,
          register: (priority) =>
            ctx.slots.register(
              {
                name: SLOT.inputDock,
                id: QUEUE_DOCK_ENTRY_ID,
                order: QUEUE_DOCK_ORDER,
                priority,
              },
              HiddenQueueDock,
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
    `bot-core: bot Main ${SLOT.inputDock}`,
  )
  return status
}
