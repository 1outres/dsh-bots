import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { EarlierState } from "./state"
import {
  followedTail,
  INITIAL_TAIL,
  itemsSettled,
  scrolledTo,
  type TailEntry,
  type TailState,
  unreadStart,
  unseenCount,
} from "./tail"

const EARLIER_SLACK_PX = 480

export interface TimelineScrollOptions {
  readonly entries: readonly TailEntry[]
  readonly earlier: EarlierState
  loadEarlier(): void
}

export interface TimelineScroll {
  readonly root: RefObject<HTMLDivElement | null>
  readonly following: boolean
  readonly unseen: number
  readonly unreadStart: string | undefined
  returnToTail(): void
}

function pinned(scroller: HTMLElement, top: { current: number }): void {
  scroller.scrollTop = scroller.scrollHeight
  top.current = scroller.scrollTop
}

function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  return element?.closest<HTMLElement>("[data-conversation-scroll]") ?? null
}

function documentHidden(): boolean {
  return typeof document !== "undefined" && document.hidden === true
}

export function useTimelineScroll(options: TimelineScrollOptions): TimelineScroll {
  const { entries, earlier, loadEarlier } = options
  const root = useRef<HTMLDivElement>(null)
  const tailRef = useRef<TailState>(INITIAL_TAIL)
  const top = useRef(0)
  const measured = useRef<{ first?: string; height: number }>({ height: 0 })
  const initial = useRef(true)
  const [tail, setTail] = useState<TailState>(INITIAL_TAIL)

  const commit = useCallback((next: TailState) => {
    tailRef.current = next
    setTail(next)
  }, [])

  useEffect(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    top.current = scroller.scrollTop
    const onScroll = () => {
      commit(scrolledTo(tailRef.current, top.current, scroller, documentHidden()))
      top.current = scroller.scrollTop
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
      if (tailRef.current.following && !documentHidden()) pinned(scroller, top)
      measured.current = { ...measured.current, height: scroller.scrollHeight }
    })
    const observeSiblings = () => {
      for (const child of scroller.children) observer.observe(child)
    }
    const siblings = new MutationObserver(observeSiblings)
    observer.observe(content)
    observer.observe(scroller)
    observeSiblings()
    siblings.observe(scroller, { childList: true })
    return () => {
      siblings.disconnect()
      observer.disconnect()
    }
  }, [])

  const first = entries[0]?.id
  useLayoutEffect(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    const previous = measured.current
    const settled = itemsSettled(tailRef.current, entries, {
      hidden: documentHidden(),
      initial: initial.current,
    })
    initial.current = false
    if (settled.pin) {
      pinned(scroller, top)
    } else if (previous.first !== undefined && previous.first !== first) {
      scroller.scrollTop += scroller.scrollHeight - previous.height
    }
    top.current = scroller.scrollTop
    measured.current = { ...(first === undefined ? {} : { first }), height: scroller.scrollHeight }
    commit(settled.tail)
    if (scroller.scrollTop < EARLIER_SLACK_PX && earlier.kind === "more") loadEarlier()
  }, [entries, first, earlier.kind, loadEarlier, commit])

  const returnToTail = useCallback(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    pinned(scroller, top)
    commit(followedTail(tailRef.current))
  }, [commit])

  return {
    root,
    following: tail.following,
    unseen: unseenCount(tail, entries),
    unreadStart: unreadStart(tail, entries),
    returnToTail,
  }
}
