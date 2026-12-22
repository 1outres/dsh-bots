import { type ComponentType, createElement, lazy, Suspense } from "react"

export function lazyComponent<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
): ComponentType<Props> {
  const Lazy = lazy(() => load().then((component) => ({ default: component })))
  return function LazyComponent(props: Props) {
    return createElement(Suspense, { fallback: null }, createElement(Lazy, props))
  }
}
