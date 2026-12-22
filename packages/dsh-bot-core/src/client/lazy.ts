import { type ComponentType, createElement, lazy, Suspense } from "react"
import { useObservable } from "./hooks"
import type { Observable } from "./types"

export function lazyComponent<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): ComponentType<Props> {
  const Lazy = lazy(() => load().then((component) => ({ default: component })))
  return function LazyComponent(props: Props) {
    return createElement(Suspense, { fallback: null }, createElement(Lazy, props))
  }
}

export function lazyOn<Props extends object, State>(
  load: () => Promise<ComponentType<Props>>,
  source: (props: Props) => Observable<State>,
  shown: (state: State) => boolean,
): ComponentType<Props> {
  const Lazy = lazy(() => load().then((component) => ({ default: component })))
  return function LazyOn(props: Props) {
    const state = useObservable(source(props))
    if (!shown(state)) return null
    return createElement(Suspense, { fallback: null }, createElement(Lazy, props))
  }
}
