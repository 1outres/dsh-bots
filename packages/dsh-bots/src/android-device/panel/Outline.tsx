import type { ScreenSize } from "../contract"
import type { NamedElement, OutlineElement, StillFrame } from "../screen/contract"
import type { Translate } from "./translate"

export interface OutlineProps {
  readonly t: Translate
  readonly frame: StillFrame
  readonly touch: boolean
  onPress(element: NamedElement): void
}

const TOLD_STATES = ["password", "focused", "checked", "selected", "disabled"] as const
const PRESSABLE = ["clickable", "long-clickable", "checkable"] as const

function describe(t: Translate, { role, label, states }: OutlineElement): string {
  const told = TOLD_STATES.filter((state) => states.includes(state)).map((state) =>
    t(`secure.state.${state}`),
  )
  return [label === "" ? role : label, ...told].join(" · ")
}

const isWithin = ({ x, y, width, height }: OutlineElement["rect"], screen: ScreenSize) => {
  const middle = { x: x + width / 2, y: y + height / 2 }
  return middle.x >= 0 && middle.y >= 0 && middle.x < screen.width && middle.y < screen.height
}

function remarkOf({ outline }: StillFrame) {
  if (outline === null || outline.current) return outline?.elements.length === 0 ? "empty" : null
  if (outline.problem !== null) return "failed"
  return outline.elements.length === 0 ? "unread" : "old"
}

export function Outline({ t, frame, touch, onPress }: OutlineProps) {
  const { outline } = frame
  if (outline === null) return null
  const remark = remarkOf(frame)
  return (
    <section className="dsnd-outline" aria-label={t("secure.list")}>
      <p className="dsnd-outline-note">{t("secure.title")}</p>
      {remark !== null && (
        <p className="dsnd-detail" role="status">
          {t(`secure.${remark}`)}
          {outline.problem !== null && ` (${outline.problem})`}
        </p>
      )}
      <ul className="dsnd-elements" data-dim={!outline.current || undefined}>
        {outline.elements.map((element) => {
          const { x, y, width, height } = element.rect
          const key = `${element.role}/${element.label}/${x},${y},${width}x${height}`
          const text = describe(t, element)
          return (
            <li key={key}>
              {PRESSABLE.some((state) => element.states.includes(state)) ? (
                <button
                  type="button"
                  className="dsnd-element"
                  data-dsnd-element=""
                  disabled={
                    !touch ||
                    !isWithin(element.rect, frame.screen) ||
                    element.states.includes("disabled")
                  }
                  onClick={() => onPress(element)}
                >
                  {text}
                </button>
              ) : (
                <span className="dsnd-element" data-dsnd-element="">
                  {text}
                </span>
              )}
            </li>
          )
        })}
      </ul>
      {outline.omitted > 0 && (
        <p className="dsnd-outline-note">{t("secure.omitted", { count: outline.omitted })}</p>
      )}
    </section>
  )
}
