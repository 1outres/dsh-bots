export interface Box {
  readonly top: number
  readonly bottom: number
}

export interface ItemBox extends Box {
  readonly id: string
}

export function visibleBottom(scroller: Box, seat: Box | undefined): number {
  if (seat === undefined) return scroller.bottom
  const overlaps = seat.top < scroller.bottom && seat.bottom > scroller.top
  return overlaps ? seat.top : scroller.bottom
}

export function lastSeen(boxes: readonly ItemBox[], bottom: number): string | undefined {
  let seen: string | undefined
  for (const box of boxes) {
    if (box.bottom <= bottom) seen = box.id
  }
  return seen
}
