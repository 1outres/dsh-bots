import { useEffect, useRef, useState } from "react"
import type { BotReadingView } from "../../shared/reading"
import { ownMessageAdded, type TailEntry } from "../main-view/tail"
import { initialLine, type LineState, updateLine } from "./line"

export interface ReadingLine {
  readonly line: LineState
  readonly ownEpoch: number
}

export function useReadingLine(
  reading: BotReadingView,
  entries: readonly TailEntry[],
  watching: boolean,
): ReadingLine {
  const [line, setLine] = useState<LineState>(() => initialLine(reading))
  const [ownEpoch, setOwnEpoch] = useState(0)
  const previousLast = useRef<string | undefined | null>(null)
  const handledOwn = useRef(0)
  useEffect(() => {
    const last = entries.at(-1)?.id
    const previous = previousLast.current
    previousLast.current = last
    if (previous === null) return
    if (ownMessageAdded(previous, entries)) setOwnEpoch((value) => value + 1)
  }, [entries])
  useEffect(() => {
    const own = ownEpoch !== handledOwn.current
    handledOwn.current = ownEpoch
    setLine((current) => updateLine(current, reading, own, watching))
  }, [reading, ownEpoch, watching])
  return { line, ownEpoch }
}
