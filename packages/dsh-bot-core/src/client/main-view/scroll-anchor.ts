export interface AnchorBox {
  readonly id: string
  readonly top: number
  readonly bottom: number
}

export interface ScrollAnchor {
  readonly id: string
  readonly offset: number
}

export function pickAnchor(
  boxes: readonly AnchorBox[],
  viewportTop: number,
): ScrollAnchor | undefined {
  const first = boxes.find((box) => box.bottom > viewportTop)
  return first === undefined ? undefined : { id: first.id, offset: first.top - viewportTop }
}

export function anchorShift(anchor: ScrollAnchor, box: AnchorBox, viewportTop: number): number {
  return box.top - viewportTop - anchor.offset
}
