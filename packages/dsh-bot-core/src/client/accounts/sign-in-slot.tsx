import { createContext, type ReactNode, useContext, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { ConnectionSignInProps, ConnectionSignInSlot } from "../../connection-sign-in-contract"
import { useObservable } from "../hooks"
import { createStore, derive, type Observable, type Store } from "../observable"

export const CONNECTION_SIGN_IN_SLOT: ConnectionSignInSlot = "bot-core.connection.sign-in"

export type RenderSignInSlot = (
  key: ConnectionSignInSlot,
  owner: ConnectionSignInProps,
  options: { readonly entryKey: string; readonly fallback: ReactNode },
) => ReactNode

export interface SignInSeat {
  readonly id: number
  readonly element: HTMLElement
  readonly owner: ConnectionSignInProps
  readonly fallback: ReactNode
}

export interface SignInSeats extends Observable<readonly SignInSeat[]> {
  readonly hosted: Observable<boolean>
  take(seat: Omit<SignInSeat, "id">): { update(seat: Omit<SignInSeat, "id">): void; leave(): void }
  host(): () => void
}

export function createSignInSeats(): SignInSeats {
  const store: Store<readonly SignInSeat[]> = createStore<readonly SignInSeat[]>([])
  const hosts = createStore(0)
  const hosted = derive([hosts], (count) => count > 0)
  let next = 0
  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    hosted,
    host() {
      hosts.update((count) => count + 1)
      let left = false
      return () => {
        if (left) return
        left = true
        hosts.update((count) => count - 1)
      }
    },
    take(seat) {
      const id = ++next
      store.update((seats) => [...seats, { ...seat, id }])
      return {
        update: (changed) =>
          store.update((seats) =>
            seats.map((item) => (item.id === id ? { ...changed, id } : item)),
          ),
        leave: () => store.update((seats) => seats.filter((item) => item.id !== id)),
      }
    },
  }
}

export interface SignInHostFace {
  readonly seats: SignInSeats
}

export function seatBody(seat: SignInSeat, renderSlot: RenderSignInSlot): ReactNode {
  return renderSlot(CONNECTION_SIGN_IN_SLOT, seat.owner, {
    entryKey: seat.owner.provider.id,
    fallback: seat.fallback,
  })
}

export function SignInSlotHost(props: SignInHostFace & { readonly renderSlot: RenderSignInSlot }) {
  const seats = useObservable(props.seats)
  useLayoutEffect(() => props.seats.host(), [props.seats])
  return (
    <>
      {seats.map((seat) =>
        createPortal(seatBody(seat, props.renderSlot), seat.element, String(seat.id)),
      )}
    </>
  )
}

const SignInSeatsContext = createContext<SignInSeats | undefined>(undefined)

export function SignInSeatsProvider(props: {
  readonly seats: SignInSeats
  readonly children: ReactNode
}) {
  return (
    <SignInSeatsContext.Provider value={props.seats}>{props.children}</SignInSeatsContext.Provider>
  )
}

export function SignInSeat(props: {
  readonly owner: ConnectionSignInProps
  readonly fallback: ReactNode
}) {
  const seats = useContext(SignInSeatsContext)
  if (seats === undefined) {
    throw new Error("bot-core: the sign-in screen is drawn outside a settings screen")
  }
  const ref = useRef<HTMLDivElement>(null)
  const [taken, setTaken] = useState<ReturnType<SignInSeats["take"]> | undefined>(undefined)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    const seat = seats.take({ element, owner: props.owner, fallback: props.fallback })
    setTaken(seat)
    return () => seat.leave()
  }, [seats])
  useLayoutEffect(() => {
    const element = ref.current
    if (taken === undefined || element === null) return
    taken.update({ element, owner: props.owner, fallback: props.fallback })
  }, [taken, props.owner, props.fallback])
  const hosted = useObservable(seats.hosted)
  return (
    <div ref={ref} className="dshb-connections-sign-in" data-dshb-sign-in-seat="">
      {hosted ? null : props.fallback}
    </div>
  )
}
