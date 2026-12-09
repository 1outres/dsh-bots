import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { MainTimelineItem } from "../../shared/main-view"
import type { EarlierState } from "./state"
import {
  followedTail,
  INITIAL_TAIL,
  itemsSettled,
  nearTail,
  scrolledTo,
  type TailState,
  unseenCount,
} from "./tail"

const EARLIER_SLACK_PX = 480

export interface TimelineScrollOptions {
  readonly items: readonly MainTimelineItem[]
  readonly earlier: EarlierState
  loadEarlier(): void
}

export interface TimelineScroll {
  readonly root: RefObject<HTMLDivElement>
  readonly following: boolean
  readonly unseen: number
  returnToTail(): void
}

function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  return element?.closest<HTMLElement>("[data-conversation-scroll]") ?? null
}

export function useTimelineScroll(options: TimelineScrollOptions): TimelineScroll {
  const { items, earlier, loadEarlier } = options
  const root = useRef<HTMLDivElement>(null)
  const tailRef = useRef<TailState>(INITIAL_TAIL)
  const measured = useRef<{ first?: string; height: number }>({ height: 0 })
  const [tail, setTail] = useState<TailState>(INITIAL_TAIL)

  const commit = useCallback((next: TailState) => {
    tailRef.current = next
    setTail(next)
  }, [])

  useEffect(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    const onScroll = () => {
      commit(scrolledTo(tailRef.current, nearTail(scroller)))
      if (scroller.scrollTop < EARLIER_SLACK_PX) loadEarlier()
    }
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [commit, loadEarlier])

  useEffect(() => {
    const content = root.current
    const scroller = scrollerOf(content)
    if (content === null || scroller === null) return
    const observer = new ResizeObserver(() => {
      if (tailRef.current.following) scroller.scrollTop = scroller.scrollHeight
      measured.current = { ...measured.current, height: scroller.scrollHeight }
    })
    observer.observe(content)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  const first = items[0]?.id
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    const previous = measured.current
    const settled = itemsSettled(tailRef.current, items)
    if (settled.pin) {
      scroller.scrollTop = scroller.scrollHeight
    } else if (previous.first !== undefined && previous.first !== first) {
      scroller.scrollTop += scroller.scrollHeight - previous.height
    }
    measured.current = { ...(first === undefined ? {} : { first }), height: scroller.scrollHeight }
    commit(settled.tail)
    if (scroller.scrollTop < EARLIER_SLACK_PX && earlier.kind === "more") loadEarlier()
  }, [items, first, earlier.kind, loadEarlier, commit])

  const returnToTail = useCallback(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    scroller.scrollTop = scroller.scrollHeight
    commit(followedTail(tailRef.current))
  }, [commit])

  return { root, following: tail.following, unseen: unseenCount(tail, items), returnToTail }
}
