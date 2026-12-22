const COMPOSER_VIEWPORT_FRACTION = 0.4

export const composerTextMaxHeight = (viewportHeight: number): number =>
  Math.max(0, Math.floor(viewportHeight * COMPOSER_VIEWPORT_FRACTION))
