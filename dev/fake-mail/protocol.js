const CRLF = Buffer.from("\r\n")

export function createLineReader(onCommand) {
  let buffer = Buffer.alloc(0)
  let parts = []
  let waiting = 0
  let continued = false
  let rawLine
  return {
    push(chunk, write) {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        if (waiting > 0) {
          if (buffer.length < waiting) return
          parts.push({ literal: buffer.subarray(0, waiting) })
          buffer = buffer.subarray(waiting)
          waiting = 0
          continued = false
          continue
        }
        const end = buffer.indexOf(CRLF)
        if (end < 0) return
        const line = buffer.subarray(0, end).toString("utf8")
        buffer = buffer.subarray(end + 2)
        if (rawLine !== undefined) {
          const handler = rawLine
          rawLine = undefined
          handler(line)
          continue
        }
        const literal = /\{(\d+)(\+?)\}$/.exec(line)
        if (literal !== null) {
          parts.push({ text: line.slice(0, literal.index) })
          waiting = Number(literal[1])
          if (literal[2] !== "+" && !continued) write("+ Ready for literal data\r\n")
          continued = literal[2] === "+"
          if (waiting === 0) {
            parts.push({ literal: Buffer.alloc(0) })
          }
          continue
        }
        parts.push({ text: line })
        const command = parts
        parts = []
        onCommand(command)
      }
    },
    expectLine(handler) {
      rawLine = handler
    },
    pending() {
      return buffer.length
    },
  }
}

export function tokenize(parts) {
  const root = []
  const stack = [root]
  const top = () => stack[stack.length - 1]
  for (const part of parts) {
    if (part.literal !== undefined) {
      top().push({ type: "literal", value: part.literal })
      continue
    }
    const text = part.text
    let index = 0
    while (index < text.length) {
      const char = text[index]
      if (char === " ") {
        index += 1
      } else if (char === "(") {
        const list = []
        top().push(list)
        stack.push(list)
        index += 1
      } else if (char === ")") {
        if (stack.length > 1) stack.pop()
        index += 1
      } else if (char === '"') {
        let value = ""
        index += 1
        while (index < text.length && text[index] !== '"') {
          if (text[index] === "\\") index += 1
          value += text[index] ?? ""
          index += 1
        }
        index += 1
        top().push({ type: "string", value })
      } else {
        let value = ""
        let depth = 0
        while (index < text.length) {
          const next = text[index]
          if (depth === 0 && (next === " " || next === "(" || next === ")")) break
          if (next === "[") depth += 1
          if (next === "]") depth -= 1
          value += next
          index += 1
        }
        top().push({ type: "atom", value })
      }
    }
  }
  return root
}

export function textOf(token) {
  if (token === undefined || Array.isArray(token)) return undefined
  if (token.type === "literal") return token.value.toString("utf8")
  return token.value
}

export function decodeMailboxName(name) {
  return name.replace(/&([^-]*)-/g, (_match, encoded) => {
    if (encoded === "") return "&"
    const bytes = Buffer.from(encoded.replace(/,/g, "/"), "base64")
    let out = ""
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      out += String.fromCharCode(bytes.readUInt16BE(index))
    }
    return out
  })
}

export function encodeMailboxName(name) {
  let out = ""
  let run = ""
  const flush = () => {
    if (run === "") return
    const bytes = Buffer.alloc(run.length * 2)
    for (let index = 0; index < run.length; index += 1) {
      bytes.writeUInt16BE(run.charCodeAt(index), index * 2)
    }
    out += `&${bytes.toString("base64").replace(/=+$/, "").replace(/\//g, ",")}-`
    run = ""
  }
  for (const char of name) {
    const code = char.charCodeAt(0)
    if (code >= 0x20 && code <= 0x7e) {
      flush()
      out += char === "&" ? "&-" : char
    } else {
      run += char
    }
  }
  flush()
  return out
}

export function quoted(text) {
  if (/[\r\n]/.test(text) || /[^\x20-\x7e]/.test(text)) {
    const bytes = Buffer.from(text, "utf8")
    return `{${bytes.length}}\r\n${text}`
  }
  return `"${text.replace(/(["\\])/g, "\\$1")}"`
}

export function decodeWords(value) {
  return value
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_match, charset, kind, text) => {
      const bytes =
        kind.toUpperCase() === "B"
          ? Buffer.from(text, "base64")
          : Buffer.from(
              text
                .replace(/_/g, " ")
                .replace(/=([0-9A-Fa-f]{2})/g, (_hex, code) =>
                  String.fromCharCode(Number.parseInt(code, 16)),
                ),
              "latin1",
            )
      try {
        return new TextDecoder(charset).decode(bytes)
      } catch {
        return bytes.toString("utf8")
      }
    })
}

export function splitMessage(raw) {
  const at = raw.indexOf("\r\n\r\n")
  if (at < 0) return { header: raw, body: Buffer.alloc(0) }
  return { header: raw.subarray(0, at + 4), body: raw.subarray(at + 4) }
}

export function headerFields(raw) {
  const text = splitMessage(raw).header.toString("utf8")
  const fields = []
  for (const line of text.split("\r\n")) {
    if (line === "") continue
    if (/^[ \t]/.test(line) && fields.length > 0) {
      fields[fields.length - 1].value += ` ${line.trim()}`
      continue
    }
    const colon = line.indexOf(":")
    if (colon < 0) continue
    fields.push({
      name: line.slice(0, colon).trim().toLowerCase(),
      value: line.slice(colon + 1).trim(),
    })
  }
  return fields
}

export function bodyText(raw) {
  const body = splitMessage(raw).body.toString("utf8")
  const decoded = [body]
  for (const block of body.match(/(?:^[A-Za-z0-9+/=]{8,}\r?\n)+/gm) ?? []) {
    decoded.push(Buffer.from(block.replace(/\s+/g, ""), "base64").toString("utf8"))
  }
  decoded.push(
    body
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/g, (_match, code) => String.fromCharCode(Number.parseInt(code, 16))),
  )
  return decoded.join("\n")
}

export function addressesIn(value) {
  return [...value.matchAll(/[^\s<>,;:"]+@[^\s<>,;:"]+/g)].map((match) => match[0].toLowerCase())
}

export function rewriteHeaders(raw, { drop, prepend }) {
  const { header, body } = splitMessage(raw)
  const lines = header
    .toString("utf8")
    .replace(/\r\n\r\n$/, "")
    .split("\r\n")
  const fields = []
  for (const line of lines) {
    if (line === "") continue
    if (/^[ \t]/.test(line) && fields.length > 0) fields[fields.length - 1].push(line)
    else fields.push([line])
  }
  const kept = fields.filter((field) => {
    const text = field.join("\r\n")
    const colon = text.indexOf(":")
    if (colon < 0) return true
    const name = text.slice(0, colon).trim().toLowerCase()
    const value = text
      .slice(colon + 1)
      .replace(/\r\n[ \t]+/g, " ")
      .trim()
    return !drop(name, value)
  })
  const head = [...prepend, ...kept.map((field) => field.join("\r\n"))].join("\r\n")
  return Buffer.concat([Buffer.from(`${head}\r\n\r\n`), body])
}
