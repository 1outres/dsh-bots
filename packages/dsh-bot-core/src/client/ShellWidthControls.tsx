import {
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useLayoutEffect,
  useRef,
} from "react"
import type { ShellPhase } from "./shell-phase"

const WIDTH_PREF_KEY = "dsh.conversation.contentWidth"
const CONTENT_MIN = 640
const CONTENT_EDGE_BUDGET = 176
const WHEEL_DELTA_LINE = 1
const WHEEL_DELTA_PAGE = 2
const FALLBACK_WHEEL_LINE_PX = 16

export interface ShellWidthControlsProps {
  readonly container: HTMLDivElement | null
  readonly phase: ShellPhase
}

function readWidthPreference(): number | null {
  let raw: string | null
  try {
    raw = localStorage.getItem(WIDTH_PREF_KEY)
  } catch {
    return null
  }
  if (raw === null) return null
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 ? value : null
}

export function resolveContentWidth(columnWidth: number, preference: number | null): number {
  const max = Math.max(CONTENT_MIN, columnWidth - CONTENT_EDGE_BUDGET)
  if (preference !== null) return Math.min(Math.max(preference, CONTENT_MIN), max)
  return Math.max(680, Math.min(columnWidth * 0.64, 880))
}

function widthPerPixel(body: HTMLElement): number {
  const scrollport = body.querySelector<HTMLElement>("[data-conversation-scroll]")
  if (scrollport === null) return 2
  return Number.parseFloat(getComputedStyle(scrollport).paddingInlineEnd) > 0 ? 1 : 2
}

function wheelDeltaY(event: ReactWheelEvent, scrollport: HTMLElement): number {
  if (event.deltaMode === WHEEL_DELTA_LINE) {
    const lineHeight = Number.parseFloat(getComputedStyle(scrollport).lineHeight)
    return event.deltaY * (Number.isFinite(lineHeight) ? lineHeight : FALLBACK_WHEEL_LINE_PX)
  }
  if (event.deltaMode === WHEEL_DELTA_PAGE) return event.deltaY * scrollport.clientHeight
  return event.deltaY
}

interface HandleProps {
  side: "left" | "right"
  onStart: () => number
  scale: () => number
  onDrag: (width: number) => void
  onCommit: (width: number) => void
  onEnd: () => void
}

function WidthHandle(props: HandleProps) {
  const dragging = useRef(false)
  const width = useRef(0)
  const origin = useRef(0)
  const latest = useRef(0)
  const applied = useRef(0)
  const frame = useRef<number | null>(null)
  const callbacks = useRef(props)
  callbacks.current = props

  const outwardWidth = () => {
    const dx = latest.current - applied.current
    applied.current = latest.current
    const outward = callbacks.current.side === "right" ? dx : -dx
    width.current += outward * callbacks.current.scale()
    return width.current
  }
  const cancelFrame = () => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current)
      frame.current = null
    }
  }
  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    origin.current = event.clientX
    latest.current = event.clientX
    applied.current = event.clientX
    width.current = callbacks.current.onStart()
    dragging.current = true
    event.currentTarget.toggleAttribute("data-dragging", true)
  }, [])
  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    const box = event.currentTarget.getBoundingClientRect()
    event.currentTarget.style.setProperty(
      "--dsh-width-handle-pointer-y",
      `${event.clientY - box.top}px`,
    )
    latest.current = event.clientX
    frame.current ??= requestAnimationFrame(() => {
      frame.current = null
      callbacks.current.onDrag(outwardWidth())
    })
  }, [])
  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
    dragging.current = false
    event.currentTarget.toggleAttribute("data-dragging", false)
    event.currentTarget.releasePointerCapture(event.pointerId)
    cancelFrame()
    latest.current = event.clientX
    if (latest.current !== origin.current) callbacks.current.onCommit(outwardWidth())
    callbacks.current.onEnd()
  }, [])
  const onPointerCancel = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    dragging.current = false
    event.currentTarget.toggleAttribute("data-dragging", false)
    cancelFrame()
    callbacks.current.onEnd()
  }, [])
  const onWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    const body = event.currentTarget.closest("[data-conversation-content]")
    if (body === null) return
    const scrollport = body.querySelector<HTMLElement>("[data-conversation-scroll]")
    if (scrollport === null) return
    if (event.ctrlKey || event.deltaY === 0) return
    scrollport.scrollBy({ top: wheelDeltaY(event, scrollport) })
  }, [])

  return (
    <div
      className="dshb-width-handle"
      data-side={props.side}
      data-width-handle={props.side}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onPointerCancel}
      onWheel={onWheel}
    />
  )
}

function WidthHandles(props: {
  readonly container: HTMLDivElement
  readonly onStart: () => number
  readonly onDrag: (width: number) => void
  readonly onCommit: (width: number) => void
  readonly onEnd: () => void
}) {
  const scale = useCallback((): number => widthPerPixel(props.container), [props.container])
  return (["left", "right"] as const).map((side) => (
    <WidthHandle
      key={side}
      side={side}
      onStart={props.onStart}
      scale={scale}
      onDrag={props.onDrag}
      onCommit={props.onCommit}
      onEnd={props.onEnd}
    />
  ))
}

export function ShellWidthControls({ container, phase }: ShellWidthControlsProps) {
  const publishWidths = useCallback((element: HTMLDivElement, column: number): void => {
    element.style.setProperty("--dsh-conversation-column-width", `${column}px`)
    const preference = readWidthPreference()
    if (preference === null) element.style.removeProperty("--dsh-chat-user-width")
    else
      element.style.setProperty(
        "--dsh-chat-user-width",
        `${resolveContentWidth(column, preference)}px`,
      )
  }, [])

  useLayoutEffect(() => {
    if (container === null) return
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        for (const size of entry.borderBoxSize) {
          publishWidths(container, Math.round(size.inlineSize))
        }
      }
    })
    observer.observe(container, { box: "border-box" })
    publishWidths(container, container.offsetWidth)
    return () => {
      observer.disconnect()
    }
  }, [container, publishWidths])

  const onStart = useCallback((): number => {
    if (container === null) return 680
    return resolveContentWidth(container.offsetWidth, readWidthPreference())
  }, [container])
  const onDrag = useCallback(
    (width: number): void => {
      if (container === null) return
      container.style.setProperty(
        "--dsh-chat-user-width",
        `${resolveContentWidth(container.offsetWidth, width)}px`,
      )
    },
    [container],
  )
  const onCommit = useCallback(
    (width: number): void => {
      if (container === null) return
      try {
        localStorage.setItem(WIDTH_PREF_KEY, `${resolveContentWidth(container.offsetWidth, width)}`)
      } catch {}
    },
    [container],
  )
  const onEnd = useCallback((): void => {
    if (container !== null) publishWidths(container, container.offsetWidth)
  }, [container, publishWidths])

  if (container === null || phase !== "active") return null
  return (
    <WidthHandles
      container={container}
      onStart={onStart}
      onDrag={onDrag}
      onCommit={onCommit}
      onEnd={onEnd}
    />
  )
}
