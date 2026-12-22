export function hasMoreRight(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number,
): boolean {
  return scrollWidth - scrollLeft - clientWidth > 1
}
