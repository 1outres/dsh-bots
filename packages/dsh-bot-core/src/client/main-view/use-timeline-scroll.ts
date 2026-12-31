import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { initialTarget, lineShift } from "../reading/initial"
import { visibleBottom } from "../reading/seen"
import { type AnchorBox, anchorShift, pickAnchor, type ScrollAnchor } from "./scroll-anchor"
import type { EarlierState } from "./state"
import {
  followedTail,
  INITIAL_TAIL,
  itemsSettled,
  scrolledTo,
  type TailEntry,
  type TailState,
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

function itemBoxes(scroller: HTMLElement): readonly AnchorBox[] {
  const origin = scroller.getBoundingClientRect().top
  return [...scroller.querySelectorAll<HTMLElement>("[data-dshb-main-view-item]")].flatMap(
    (item) => {
      const id = item.getAttribute("data-dshb-main-view-item")
      if (id === null) return []
      const rect = item.getBoundingClientRect()
      return [{ id, top: rect.top - origin, bottom: rect.bottom - origin }]
    },
  )
}

function captureAnchor(scroller: HTMLElement, anchor: { current: ScrollAnchor | undefined }): void {
  const boxes = itemBoxes(scroller)
  anchor.current = pickAnchor(boxes, 0)
}

function lineOffset(scroller: HTMLElement, root: HTMLElement | null): number | undefined {
  const line = lineElement(root)
  return line === null
    ? undefined
    : line.getBoundingClientRect().top - scroller.getBoundingClientRect().top
}

function lineElement(root: HTMLElement | null): HTMLElement | null {
  return root?.querySelector<HTMLElement>("[data-dshb-main-view-unread]") ?? null
}

export function useTimelineScroll(options: TimelineScrollOptions): TimelineScroll {
  const { entries, earlier, loadEarlier } = options
  const root = useRef<HTMLDivElement>(null)
  const tailRef = useRef<TailState>(INITIAL_TAIL)
  const top = useRef(0)
  const measured = useRef<{ first?: string; height: number }>({ height: 0 })
  const anchor = useRef<ScrollAnchor | undefined>(undefined)
  const linePlace = useRef<number | undefined>(undefined)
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
      if (scroller.scrollTop !== top.current) linePlace.current = undefined
      commit(scrolledTo(tailRef.current, top.current, scroller, documentHidden()))
      top.current = scroller.scrollTop
      captureAnchor(scroller, anchor)
      if (scroller.scrollTop < EARLIER_SLACK_PX) loadEarlier()
    }
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [commit, loadEarlier])

  useEffect(() => {
    const content = root.current
    const scroller = scrollerOf(content)
    if (content === null || scroller === null) return
    const keepLine = () => {
      const place = linePlace.current
      if (place === undefined) return
      const offset = lineOffset(scroller, content)
      if (offset === undefined) {
        linePlace.current = undefined
        return
      }
      const shift = lineShift(place, offset)
      if (shift === 0) return
      scroller.scrollTop += shift
      top.current = scroller.scrollTop
    }
    const observer = new ResizeObserver(() => {
      if (tailRef.current.following && !documentHidden()) pinned(scroller, top)
      else keepLine()
      captureAnchor(scroller, anchor)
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
    if (initial.current) {
      initial.current = false
      const content = root.current
      const scrollerRect = scroller.getBoundingClientRect()
      const seat = scroller.querySelector<HTMLElement>("[data-composer-seat]")
      const bottom = visibleBottom(scrollerRect, seat?.getBoundingClientRect())
      const line = lineElement(content)
      const lineRect = line?.getBoundingClientRect()
      const target = initialTarget({
        unread: line !== null,
        lineTop: lineRect?.top,
        contentBottom: content?.getBoundingClientRect().bottom ?? scrollerRect.bottom,
        scrollerTop: scrollerRect.top,
        visibleBottom: bottom,
        scrollTop: scroller.scrollTop,
      })
      if (target.kind === "end") {
        pinned(scroller, top)
      } else {
        scroller.scrollTop = target.scrollTop
        top.current = scroller.scrollTop
      }
      const following = target.kind === "end"
      linePlace.current = target.kind === "line" ? lineOffset(scroller, content) : undefined
      commit({ following, lastId: entries.at(-1)?.id })
      captureAnchor(scroller, anchor)
      measured.current = {
        ...(first === undefined ? {} : { first }),
        height: scroller.scrollHeight,
      }
      if (scroller.scrollTop < EARLIER_SLACK_PX && earlier.kind === "more") loadEarlier()
      return
    }
    const settled = itemsSettled(tailRef.current, entries, { hidden: documentHidden() })
    if (settled.pin) {
      pinned(scroller, top)
      linePlace.current = undefined
    } else if (previous.first !== undefined && previous.first !== first) {
      const known = anchor.current
      const boxes = itemBoxes(scroller)
      const target = known === undefined ? undefined : boxes.find((box) => box.id === known.id)
      if (known !== undefined && target !== undefined) {
        scroller.scrollTop += anchorShift(known, target, 0)
      } else {
        scroller.scrollTop += scroller.scrollHeight - previous.height
      }
      if (linePlace.current !== undefined) linePlace.current = lineOffset(scroller, root.current)
    }
    if (settled.tail.following) linePlace.current = undefined
    top.current = scroller.scrollTop
    captureAnchor(scroller, anchor)
    measured.current = {
      ...(first === undefined ? {} : { first }),
      height: scroller.scrollHeight,
    }
    commit(settled.tail)
    const shrank = scroller.scrollHeight < previous.height
    if (!shrank && scroller.scrollTop < EARLIER_SLACK_PX && earlier.kind === "more") loadEarlier()
  }, [entries, first, earlier.kind, loadEarlier, commit])

  const returnToTail = useCallback(() => {
    const scroller = scrollerOf(root.current)
    if (scroller === null) return
    pinned(scroller, top)
    linePlace.current = undefined
    commit(followedTail(tailRef.current))
  }, [commit])

  return {
    root,
    following: tail.following,
    returnToTail,
  }
}
