const MARK = /^[0-9a-f]{32}$/

export function checkMark(mark: string): string {
  if (!MARK.test(mark)) throw new Error("a mark is 32 lower-case hex digits")
  return mark
}

export const markElement = (attribute: string, mark: string) =>
  `(element) => { element.setAttribute("${attribute}", "${checkMark(mark)}"); return "marked" }`

export const markTab = (attribute: string, mark: string) =>
  `() => { document.documentElement.setAttribute("${attribute}", "${checkMark(mark)}"); return "marked" }`
