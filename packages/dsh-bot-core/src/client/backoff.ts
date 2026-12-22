import type { Observable } from "./observable"
import type { RetryNow } from "./retry-now"

export const BASE_DELAY_MS = 1000
export const MAX_DELAY_MS = 30_000

export type Wake = "elapsed" | "reconnected" | "retry"

export function nextDelay(delay: number): number {
  return Math.min(delay * 2, MAX_DELAY_MS)
}

export function pause(
  ms: number,
  generation: Observable<object | undefined>,
  since: object | undefined,
  retry: RetryNow,
): Promise<Wake> {
  return new Promise<Wake>((resolve) => {
    const offs: (() => void)[] = []
    const done = (wake: Wake) => {
      clearTimeout(timer)
      for (const off of offs) off()
      resolve(wake)
    }
    const reconnected = () => {
      const current = generation.getSnapshot()
      return current !== undefined && current !== since
    }
    const timer = setTimeout(() => done("elapsed"), ms)
    offs.push(
      generation.subscribe(() => {
        if (reconnected()) done("reconnected")
      }),
      retry.subscribe(() => done("retry")),
    )
    if (reconnected()) done("reconnected")
  })
}
