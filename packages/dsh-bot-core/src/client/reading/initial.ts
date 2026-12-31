export const LINE_GAP_PX = 16

export interface InitialInput {
  readonly unread: boolean
  readonly lineTop: number | undefined
  readonly contentBottom: number
  readonly scrollerTop: number
  readonly visibleBottom: number
  readonly scrollTop: number
}

export type InitialTarget =
  | { readonly kind: "end" }
  | { readonly kind: "line"; readonly scrollTop: number }

export function lineShift(place: number, current: number): number {
  return current - place
}

export function initialTarget(input: InitialInput): InitialTarget {
  if (!input.unread || input.lineTop === undefined) return { kind: "end" }
  const visibleHeight = input.visibleBottom - input.scrollerTop
  if (input.contentBottom - input.lineTop <= visibleHeight) return { kind: "end" }
  return {
    kind: "line",
    scrollTop: Math.max(0, input.scrollTop + input.lineTop - input.scrollerTop - LINE_GAP_PX),
  }
}
