import { useEffect, useState } from "react"
import { nextDayStart } from "./days"

export function useDayClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), nextDayStart(now) - Date.now())
    return () => clearTimeout(timer)
  }, [now])
  return now
}
