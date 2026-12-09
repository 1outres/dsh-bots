import { useCallback, useEffect, useRef, useState } from "react"

export const COPIED_MS = 1600

export interface Copied {
  readonly copied: boolean
  copy(text: string): void
}

export function useCopied(): Copied {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const live = useRef(true)

  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      clearTimeout(timer.current)
    }
  }, [])

  const copy = useCallback((text: string) => {
    navigator.clipboard.writeText(text).then(
      () => {
        if (!live.current) return
        clearTimeout(timer.current)
        setCopied(true)
        timer.current = setTimeout(() => setCopied(false), COPIED_MS)
      },
      () => {
        if (live.current) setCopied(false)
      },
    )
  }, [])

  return { copied, copy }
}
