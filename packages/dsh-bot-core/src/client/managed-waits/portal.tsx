import { createPortal } from "react-dom"
import { useObservable } from "../hooks"
import type { ElementSeats } from "../seats"
import type { ManagedWaitCardModel } from "./card-model"
import {
  MANAGED_WAIT_CARD_SLOT,
  type ManagedWaitSessionProvider,
  type RenderManagedWaitSlot,
} from "./face"

export interface ManagedWaitPortalProps {
  readonly model: ManagedWaitCardModel
  readonly seats: ElementSeats
  readonly SessionProvider: ManagedWaitSessionProvider
  readonly renderSlot: RenderManagedWaitSlot
}

export function ManagedWaitPortal(props: ManagedWaitPortalProps) {
  const card = useObservable(props.model)
  const seats = useObservable(props.seats)
  const seat = card === undefined ? undefined : seats[card.sessionId]
  if (card === undefined || seat === undefined) return null
  const SessionProvider = props.SessionProvider
  return createPortal(
    <SessionProvider session={card.reference}>
      {props.renderSlot(MANAGED_WAIT_CARD_SLOT, {})}
    </SessionProvider>,
    seat,
  )
}
