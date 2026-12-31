import { type RefObject, useEffect, useRef } from "react"
import type { MainTimelineItem, MainTimelinePosition } from "../../shared/main-view"
import type { BotReadingView } from "../../shared/reading"
import type { Observable } from "../observable"
import { type AckCandidate, seenCandidate } from "./ack"
import { type AckLoop, createAckLoop } from "./ack-loop"
import type { Attention } from "./attention"
import { lastSeen, visibleBottom } from "./seen"

export interface ReadingAckOptions {
  readonly root: RefObject<HTMLDivElement | null>
  readonly reading: BotReadingView
  readonly items: readonly MainTimelineItem[]
  readonly ownEpoch: number
  readonly attention: Observable<Attention>
  readonly acknowledge: (through: MainTimelinePosition, revision: number) => Promise<void>
}

export function useReadingAck(options: ReadingAckOptions): void {
  const { root, reading, items, ownEpoch, attention, acknowledge } = options
  const readingRef = useRef(reading)
  const itemsRef = useRef(items)
  const acknowledgeRef = useRef(acknowledge)
  const loop = useRef<AckLoop | null>(null)
  readingRef.current = reading
  itemsRef.current = items
  acknowledgeRef.current = acknowledge

  useEffect(() => {
    const candidate = (): AckCandidate | undefined => {
      const view = readingRef.current
      if (view.state !== "ready") return undefined
      const rootElement = root.current
      const scroller = rootElement?.closest<HTMLElement>("[data-conversation-scroll]") ?? null
      if (rootElement === null || scroller === null) return undefined
      const loaded = itemsRef.current
      const ids = new Set(loaded.map((item) => item.id))
      const scrollerRect = scroller.getBoundingClientRect()
      const seat = scroller.querySelector<HTMLElement>("[data-composer-seat]")
      const bottom = visibleBottom(scrollerRect, seat?.getBoundingClientRect())
      const boxes = [
        ...scroller.querySelectorAll<HTMLElement>("[data-dshb-main-view-item]"),
      ].flatMap((element) => {
        const id = element.getAttribute("data-dshb-main-view-item")
        if (id === null || !ids.has(id)) return []
        const rect = element.getBoundingClientRect()
        return [{ id, top: rect.top, bottom: rect.bottom }]
      })
      const seen = lastSeen(boxes, bottom)
      return seenCandidate(view, loaded, seen)
    }
    const order = (): readonly MainTimelinePosition[] =>
      itemsRef.current.map((item) => ({ sessionId: item.sessionId, seq: item.seq }))
    const manual = (): boolean | undefined => {
      const view = readingRef.current
      return view.state === "ready" ? view.manual : undefined
    }
    const current = createAckLoop({
      attention,
      manual,
      candidate,
      order,
      send: (value) => acknowledgeRef.current(value.through, value.revision),
    })
    loop.current = current
    current.observeReading()
    return () => {
      current.dispose()
      loop.current = null
    }
  }, [attention, root])

  useEffect(() => {
    loop.current?.observeReading()
  }, [reading])

  useEffect(() => {
    if (ownEpoch > 0) loop.current?.ownerSent()
  }, [ownEpoch])

  useEffect(() => {
    loop.current?.reevaluate()
  }, [items])

  useEffect(() => {
    const rootElement = root.current
    const scroller = rootElement?.closest<HTMLElement>("[data-conversation-scroll]") ?? null
    if (scroller === null) return
    const reevaluate = () => loop.current?.reevaluate()
    scroller.addEventListener("scroll", reevaluate, { passive: true })
    const observer = new ResizeObserver(reevaluate)
    observer.observe(scroller)
    if (rootElement !== null) observer.observe(rootElement)
    for (const child of scroller.children) observer.observe(child)
    return () => {
      scroller.removeEventListener("scroll", reevaluate)
      observer.disconnect()
    }
  }, [root])
}
