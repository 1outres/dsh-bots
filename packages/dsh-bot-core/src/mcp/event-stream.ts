const decoder = new TextDecoder()

interface Line {
  readonly field: string
  readonly value: string
}

function parseLine(text: string): Line {
  if (text === "" || text.startsWith(":")) return { field: "", value: "" }
  const colon = text.indexOf(":")
  const field = colon < 0 ? text : text.slice(0, colon)
  const raw = colon < 0 ? "" : text.slice(colon + 1)
  return { field, value: raw.startsWith(" ") ? raw.slice(1) : raw }
}

function linesOf(text: string): readonly Line[] {
  const lines: Line[] = []
  let start = 0
  while (start <= text.length) {
    let end = start
    while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end += 1
    lines.push(parseLine(text.slice(start, end)))
    if (end >= text.length) break
    start = text[end] === "\r" && text[end + 1] === "\n" ? end + 2 : end + 1
  }
  return lines
}

export function eventStreamData(body: Uint8Array): readonly string[] {
  const payloads: string[] = []
  let data: string[] = []
  const dispatch = () => {
    if (data.length > 0) payloads.push(data.join("\n"))
    data = []
  }
  for (const line of linesOf(decoder.decode(body))) {
    if (line.field === "") {
      dispatch()
      continue
    }
    if (line.field === "data") data.push(line.value)
  }
  dispatch()
  return payloads
}
