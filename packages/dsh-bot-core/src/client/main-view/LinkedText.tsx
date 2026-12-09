import { linkSegments } from "./linkify"

export function LinkedText({ text }: { readonly text: string }) {
  return (
    <>
      {linkSegments(text).map((segment, index) =>
        segment.kind === "text" ? (
          segment.text
        ) : (
          <a key={index} href={segment.href} target="_blank" rel="noopener noreferrer">
            {segment.text}
          </a>
        ),
      )}
    </>
  )
}
