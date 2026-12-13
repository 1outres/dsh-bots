const MENTION =
  /@\[((?:[^\]\\]|\\.)*)\]\(mention:\/\/(?:[^/)\s"]+\/)?(user|group)\/[^/)\s"]+(?:\s+"[^"]*")?\)/g

const labelOf = (written: string) => written.replace(/\\(.)/g, "$1")

export function mentionedNames(markdown: string): readonly string[] {
  const names = [...markdown.matchAll(MENTION)].map(([, written = "", type]) =>
    type === "group" ? `${labelOf(written)} (group)` : labelOf(written),
  )
  return [...new Set(names)]
}
