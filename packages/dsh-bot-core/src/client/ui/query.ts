import { useEffect, useState } from "react"

export type QueryState<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "failed"; readonly message: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function useQuery<T>(key: string, load: (signal: AbortSignal) => Promise<T>): QueryState<T> {
  const [state, setState] = useState<{ readonly key: string; readonly state: QueryState<T> }>({
    key,
    state: { status: "loading" },
  })
  useEffect(() => {
    const controller = new AbortController()
    setState({ key, state: { status: "loading" } })
    load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ key, state: { status: "ready", value } })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({ key, state: { status: "failed", message: messageOf(error) } })
      },
    )
    return () => controller.abort()
  }, [key])
  return state.key === key ? state.state : { status: "loading" }
}

export type RefreshingQueryState<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T; readonly refreshing: boolean }
  | { readonly status: "failed"; readonly message: string }

export function startRefresh<T>(previous: RefreshingQueryState<T>): RefreshingQueryState<T> {
  return previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }
}

export function useRefreshingQuery<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
): RefreshingQueryState<T> {
  const [state, setState] = useState<RefreshingQueryState<T>>({ status: "loading" })
  useEffect(() => {
    if (key === null) return
    const controller = new AbortController()
    setState(startRefresh)
    load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ status: "ready", value, refreshing: false })
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "failed", message: messageOf(error) })
      },
    )
    return () => controller.abort()
  }, [key])
  return state
}
