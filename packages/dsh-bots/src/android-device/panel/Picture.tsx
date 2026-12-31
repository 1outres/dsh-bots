import { type PointerEvent, useRef } from "react"
import type { StillFrame } from "../screen/contract"
import { type Gesture, gestureOf, type Touch } from "./gesture"
import type { Translate } from "./translate"

export interface PictureProps {
  readonly t: Translate
  readonly still: StillFrame
  readonly dim: boolean
  readonly touch: boolean
  onGesture(gesture: Gesture): void
}

function touchOf(event: PointerEvent<HTMLImageElement>): Touch {
  const box = event.currentTarget.getBoundingClientRect()
  return { x: event.clientX - box.left, y: event.clientY - box.top, at: event.timeStamp }
}

export function Picture({ t, still, dim, touch, onGesture }: PictureProps) {
  const down = useRef<{ readonly touch: Touch; readonly still: StillFrame } | null>(null)
  const onDown = (event: PointerEvent<HTMLImageElement>) => {
    if (!touch || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    down.current = { touch: touchOf(event), still }
  }
  const onUp = (event: PointerEvent<HTMLImageElement>) => {
    const started = down.current
    down.current = null
    if (started === null || !touch) return
    const { width, height, screen } = started.still
    const box = event.currentTarget.getBoundingClientRect()
    onGesture(gestureOf(started.touch, touchOf(event), box, { width, height, screen }))
  }
  return (
    <img
      className="dsnd-picture"
      data-dim={dim || undefined}
      data-touch={touch || undefined}
      src={`data:${still.mediaType};base64,${still.data}`}
      width={still.width}
      height={still.height}
      alt={t("screen.alt")}
      draggable={false}
      onPointerDown={onDown}
      onPointerUp={onUp}
      onPointerCancel={() => {
        down.current = null
      }}
    />
  )
}
