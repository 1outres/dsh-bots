import net from "node:net"
import tls from "node:tls"
import {
  bodyText,
  createLineReader,
  decodeMailboxName,
  decodeWords,
  encodeMailboxName,
  headerFields,
  quoted,
  splitMessage,
  textOf,
  tokenize,
} from "./protocol.js"
import { DELIMITER } from "./store.js"

const SYSTEM_FLAGS = ["\\Answered", "\\Flagged", "\\Deleted", "\\Seen", "\\Draft"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function imapDate(date) {
  const two = (value) => String(value).padStart(2, "0")
  return `${two(date.getUTCDate())}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())} +0000`
}

function parseDay(text) {
  const match = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(text ?? "")
  if (match === null) throw new Error(`bad date ${text}`)
  const month = MONTHS.findIndex((name) => name.toLowerCase() === match[2].toLowerCase())
  return Date.UTC(Number(match[3]), month, Number(match[1]))
}

const dayOf = (date) => Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())

function parseSet(text) {
  return text.split(",").map((range) => {
    const [from, to] = range.split(":")
    return { from, to: to ?? from }
  })
}

function inSet(set, value, max) {
  const number = (item) => (item === "*" ? max : Number(item))
  return set.some((range) => {
    const a = number(range.from)
    const b = number(range.to)
    return value >= Math.min(a, b) && value <= Math.max(a, b)
  })
}

function flagsOf(entry) {
  const flags = [...entry.message.flags]
  if (entry.deleted) flags.push("\\Deleted")
  return flags
}

function patternRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
  return new RegExp(`^${escaped.replace(/\*/g, ".*").replace(/%/g, "[^/]*")}$`)
}

export function createFakeImap(options) {
  const { store, certificate, key } = options
  const mode = options.tls ?? "starttls"
  const context = tls.createSecureContext({ cert: certificate, key })
  const clientIds = []
  const commands = []
  const refusals = new Map()
  const sockets = new Set()

  const missing = new Set(options.withoutCapabilities ?? [])
  const plainLogin = mode === "none"
  const capabilities = (secure) =>
    [
      "IMAP4rev1",
      ...(secure || plainLogin ? [] : ["STARTTLS"]),
      "AUTH=PLAIN",
      "ID",
      "IDLE",
      "MOVE",
      "UIDPLUS",
      "UNSELECT",
    ]
      .filter((name) => !missing.has(name))
      .join(" ")

  function session(initial, secure) {
    let socket = initial
    let isSecure = secure
    let user
    let selected
    sockets.add(socket)
    socket.setNoDelay(true)
    const write = (text) => socket.write(text)
    const untagged = (text) => write(`* ${text}\r\n`)
    const reply = (tag, status, text) => write(`${tag} ${status} ${text}\r\n`)

    const visible = () => (selected === undefined ? [] : selected.folder.entries)
    const folderNamed = (name) => user.folders.get(decodeMailboxName(name))

    function search(tokens, useUid) {
      const entries = visible()
      const max = (field) =>
        entries.reduce((top, entry, index) => Math.max(top, field(entry, index)), 0)
      let index = 0
      if (textOf(tokens[0])?.toUpperCase() === "CHARSET") index = 2
      const keys = []
      while (index < tokens.length) {
        const [key, next] = parseKey(tokens, index)
        keys.push(key)
        index = next
      }
      const matched = entries
        .map((entry, at) => ({ entry, seq: at + 1 }))
        .filter((item) => keys.every((key) => key(item, max)))
      return matched.map((item) => (useUid ? item.entry.uid : item.seq))
    }

    function parseKey(tokens, index) {
      const token = tokens[index]
      if (Array.isArray(token)) {
        const inner = []
        let at = 0
        while (at < token.length) {
          const [key, next] = parseKey(token, at)
          inner.push(key)
          at = next
        }
        return [(item, max) => inner.every((key) => key(item, max)), index + 1]
      }
      const name = textOf(token).toUpperCase()
      const string = (at) => (textOf(tokens[at]) ?? "").toLowerCase()
      const header = (field) => (item) =>
        headerFields(item.entry.message.raw)
          .filter((entry) => entry.name === field)
          .some((entry) =>
            `${entry.value} ${decodeWords(entry.value)}`.toLowerCase().includes(string(index + 1)),
          )
      const flag = (flagName, present) => (item) =>
        flagsOf(item.entry).includes(flagName) === present
      const internal = (compare) => {
        const day = parseDay(textOf(tokens[index + 1]))
        return [(item) => compare(dayOf(item.entry.message.internalDate), day), index + 2]
      }
      switch (name) {
        case "ALL":
          return [() => true, index + 1]
        case "SEEN":
          return [flag("\\Seen", true), index + 1]
        case "UNSEEN":
          return [flag("\\Seen", false), index + 1]
        case "FLAGGED":
          return [flag("\\Flagged", true), index + 1]
        case "UNFLAGGED":
          return [flag("\\Flagged", false), index + 1]
        case "DELETED":
          return [flag("\\Deleted", true), index + 1]
        case "UNDELETED":
          return [flag("\\Deleted", false), index + 1]
        case "DRAFT":
          return [flag("\\Draft", true), index + 1]
        case "UNDRAFT":
          return [flag("\\Draft", false), index + 1]
        case "ANSWERED":
          return [flag("\\Answered", true), index + 1]
        case "UNANSWERED":
          return [flag("\\Answered", false), index + 1]
        case "FROM":
        case "TO":
        case "CC":
        case "BCC":
        case "SUBJECT":
          return [header(name.toLowerCase()), index + 2]
        case "HEADER": {
          const field = string(index + 1)
          const value = string(index + 2)
          return [
            (item) =>
              headerFields(item.entry.message.raw)
                .filter((entry) => entry.name === field)
                .some((entry) =>
                  `${entry.value} ${decodeWords(entry.value)}`.toLowerCase().includes(value),
                ),
            index + 3,
          ]
        }
        case "BODY":
          return [
            (item) =>
              bodyText(item.entry.message.raw)
                .toLowerCase()
                .includes(string(index + 1)),
            index + 2,
          ]
        case "TEXT":
          return [
            (item) =>
              `${decodeWords(splitMessage(item.entry.message.raw).header.toString("utf8"))}\n${bodyText(item.entry.message.raw)}`
                .toLowerCase()
                .includes(string(index + 1)),
            index + 2,
          ]
        case "SINCE":
          return internal((day, since) => day >= since)
        case "BEFORE":
          return internal((day, before) => day < before)
        case "ON":
          return internal((day, on) => day === on)
        case "LARGER":
          return [(item) => item.entry.message.raw.length > Number(string(index + 1)), index + 2]
        case "SMALLER":
          return [(item) => item.entry.message.raw.length < Number(string(index + 1)), index + 2]
        case "UID": {
          const set = parseSet(textOf(tokens[index + 1]))
          return [
            (item, max) =>
              inSet(
                set,
                item.entry.uid,
                max((entry) => entry.uid),
              ),
            index + 2,
          ]
        }
        case "NOT": {
          const [key, next] = parseKey(tokens, index + 1)
          return [(item, max) => !key(item, max), next]
        }
        case "OR": {
          const [left, middle] = parseKey(tokens, index + 1)
          const [right, next] = parseKey(tokens, middle)
          return [(item, max) => left(item, max) || right(item, max), next]
        }
        default: {
          if (/^[0-9*:,]+$/.test(name)) {
            const set = parseSet(name)
            return [
              (item, max) =>
                inSet(
                  set,
                  item.seq,
                  max((_entry, at) => at + 1),
                ),
              index + 1,
            ]
          }
          throw new Error(`unknown search key ${name}`)
        }
      }
    }

    function targets(setText, useUid) {
      const entries = visible()
      const set = parseSet(setText)
      const max = useUid
        ? entries.reduce((top, entry) => Math.max(top, entry.uid), 0)
        : entries.length
      return entries
        .map((entry, at) => ({ entry, seq: at + 1 }))
        .filter((item) => inSet(set, useUid ? item.entry.uid : item.seq, max))
    }

    function fetchItems(itemsToken) {
      const list = Array.isArray(itemsToken) ? itemsToken : [itemsToken]
      return list.map((token) => textOf(token).toUpperCase())
    }

    function fetch(tag, tokens, useUid) {
      const items = fetchItems(tokens[1])
      for (const item of targets(textOf(tokens[0]), useUid)) {
        const raw = item.entry.message.raw
        const values = []
        if (useUid && !items.includes("UID")) values.push(`UID ${item.entry.uid}`)
        let seen = false
        for (const name of items) {
          if (name === "UID") values.push(`UID ${item.entry.uid}`)
          else if (name === "FLAGS") values.push(`FLAGS (${flagsOf(item.entry).join(" ")})`)
          else if (name === "INTERNALDATE") {
            values.push(`INTERNALDATE "${imapDate(item.entry.message.internalDate)}"`)
          } else if (name === "RFC822.SIZE") values.push(`RFC822.SIZE ${raw.length}`)
          else {
            const section = /^BODY(\.PEEK)?\[(.*)\]$/.exec(name)
            if (section === null) throw new Error(`unknown fetch item ${name}`)
            if (section[1] === undefined) seen = true
            const which = section[2]
            const { header, body } = splitMessage(raw)
            const bytes =
              which === "" ? raw : which === "HEADER" ? header : which === "TEXT" ? body : undefined
            if (bytes === undefined) throw new Error(`unknown section ${which}`)
            values.push({ name: `BODY[${which}]`, bytes })
          }
        }
        if (seen && !item.entry.message.flags.has("\\Seen")) {
          item.entry.message.flags.add("\\Seen")
          values.push(`FLAGS (${flagsOf(item.entry).join(" ")})`)
        }
        const chunks = [Buffer.from(`* ${item.seq} FETCH (`)]
        values.forEach((value, at) => {
          if (at > 0) chunks.push(Buffer.from(" "))
          if (typeof value === "string") chunks.push(Buffer.from(value))
          else chunks.push(Buffer.from(`${value.name} {${value.bytes.length}}\r\n`), value.bytes)
        })
        chunks.push(Buffer.from(")\r\n"))
        socket.write(Buffer.concat(chunks))
      }
      reply(tag, "OK", "FETCH completed")
    }

    function storeFlags(tag, tokens, useUid) {
      const operation = textOf(tokens[1]).toUpperCase()
      const flagsToken = tokens[2]
      const flags = (Array.isArray(flagsToken) ? flagsToken : [flagsToken]).map((token) =>
        textOf(token),
      )
      const silent = operation.endsWith(".SILENT")
      for (const item of targets(textOf(tokens[0]), useUid)) {
        const apply = (flag, on) => {
          if (flag.toLowerCase() === "\\deleted") item.entry.deleted = on
          else if (on) item.entry.message.flags.add(flag)
          else item.entry.message.flags.delete(flag)
        }
        if (operation.startsWith("FLAGS")) {
          item.entry.message.flags.clear()
          item.entry.deleted = false
          for (const flag of flags) apply(flag, true)
        } else {
          for (const flag of flags) apply(flag, operation.startsWith("+"))
        }
        store.flagsChanged(user, item.entry.message)
        if (!silent) {
          untagged(
            `${item.seq} FETCH (${useUid ? `UID ${item.entry.uid} ` : ""}FLAGS (${flagsOf(item.entry).join(" ")}))`,
          )
        }
      }
      reply(tag, "OK", "STORE completed")
    }

    function copyTo(tag, tokens, useUid, moving) {
      const destination = folderNamed(textOf(tokens[1]))
      if (destination === undefined || !store.selectable(destination)) {
        reply(tag, "NO", "[TRYCREATE] no such mailbox")
        return
      }
      const items = targets(textOf(tokens[0]), useUid)
      const from = []
      const to = []
      const before = [...selected.folder.entries]
      for (const item of items) {
        const entry = store.link(user, destination, item.entry.message)
        from.push(item.entry.uid)
        to.push(entry.uid)
      }
      const code = `COPYUID ${destination.uidValidity} ${from.join(",")} ${to.join(",")}`
      if (!moving) {
        vanished(before)
        reply(tag, "OK", `[${code}] COPY completed`)
        return
      }
      untagged(`OK [${code}] moved`)
      if (destination !== selected.folder) {
        store.unlink(
          selected.folder,
          items.map((item) => item.entry),
        )
      }
      vanished(before)
      reply(tag, "OK", "MOVE completed")
    }

    function vanished(before) {
      const now = new Set(selected.folder.entries)
      const gone = before
        .map((entry, at) => ({ entry, seq: at + 1 }))
        .filter((item) => !now.has(item.entry))
        .reverse()
      for (const item of gone) untagged(`${item.seq} EXPUNGE`)
    }

    function expungeEntries(entries) {
      const before = [...selected.folder.entries]
      store.expunge(user, selected.folder, entries)
      vanished(before)
    }

    function listing(tag, tokens, command) {
      const pattern = decodeMailboxName(textOf(tokens[1]) ?? "")
      if (pattern === "") {
        untagged(`${command} (\\Noselect) "${DELIMITER}" ""`)
        reply(tag, "OK", `${command} completed`)
        return
      }
      const regex = patternRegex(pattern)
      for (const folder of user.folders.values()) {
        if (!regex.test(folder.path)) continue
        untagged(
          `${command} (${folder.attributes.join(" ")}) "${DELIMITER}" ${quoted(encodeMailboxName(folder.path))}`,
        )
      }
      reply(tag, "OK", `${command} completed`)
    }

    function open(tag, tokens, readOnly) {
      const folder = folderNamed(textOf(tokens[0]))
      if (folder === undefined || !store.selectable(folder)) {
        selected = undefined
        reply(tag, "NO", "no such mailbox")
        return
      }
      selected = { folder, readOnly }
      untagged(`FLAGS (${SYSTEM_FLAGS.join(" ")})`)
      untagged(`OK [PERMANENTFLAGS (${SYSTEM_FLAGS.join(" ")} \\*)] Flags permitted`)
      untagged(`${folder.entries.length} EXISTS`)
      untagged("0 RECENT")
      untagged(`OK [UIDVALIDITY ${folder.uidValidity}] UIDs valid`)
      untagged(`OK [UIDNEXT ${folder.uidNext}] Predicted next UID`)
      reply(
        tag,
        "OK",
        `[${readOnly ? "READ-ONLY" : "READ-WRITE"}] ${readOnly ? "EXAMINE" : "SELECT"} completed`,
      )
    }

    function append(tag, tokens) {
      const folder = folderNamed(textOf(tokens[0]))
      if (folder === undefined || !store.selectable(folder)) {
        reply(tag, "NO", "[TRYCREATE] no such mailbox")
        return
      }
      let at = 1
      let flags = []
      let date
      if (Array.isArray(tokens[at])) {
        flags = tokens[at].map((token) => textOf(token))
        at += 1
      }
      if (tokens[at]?.type === "string") {
        date = new Date(textOf(tokens[at]).replace(/^(\d+)-(\w+)-(\d+) /, "$2 $1 $3 "))
        at += 1
      }
      const literal = tokens[at]
      if (literal?.type !== "literal") throw new Error("APPEND needs a literal")
      const entry = store.append(user, folder, literal.value, flags, date)
      if (selected?.folder === folder) untagged(`${folder.entries.length} EXISTS`)
      reply(tag, "OK", `[APPENDUID ${folder.uidValidity} ${entry.uid}] APPEND completed`)
    }

    function status(tag, tokens) {
      const folder = folderNamed(textOf(tokens[0]))
      if (folder === undefined || !store.selectable(folder)) {
        reply(tag, "NO", "no such mailbox")
        return
      }
      const asked = (Array.isArray(tokens[1]) ? tokens[1] : []).map((token) =>
        textOf(token).toUpperCase(),
      )
      const values = {
        MESSAGES: folder.entries.length,
        UIDNEXT: folder.uidNext,
        UIDVALIDITY: folder.uidValidity,
        UNSEEN: folder.entries.filter((entry) => !entry.message.flags.has("\\Seen")).length,
        RECENT: 0,
      }
      untagged(
        `STATUS ${quoted(encodeMailboxName(folder.path))} (${asked
          .filter((name) => name in values)
          .map((name) => `${name} ${values[name]}`)
          .join(" ")})`,
      )
      reply(tag, "OK", "STATUS completed")
    }

    function folderChange(tag, problem, verb) {
      if (problem === undefined) reply(tag, "OK", `${verb} completed`)
      else reply(tag, "NO", problem)
    }

    function upgrade(tag) {
      reply(tag, "OK", "Begin TLS negotiation now")
      const plain = socket
      plain.removeAllListeners("data")
      const secureSocket = new tls.TLSSocket(plain, { isServer: true, secureContext: context })
      sockets.add(secureSocket)
      socket = secureSocket
      isSecure = true
      secureSocket.on("data", (chunk) => reader.push(chunk, write))
      secureSocket.on("error", () => secureSocket.destroy())
    }

    function authenticated(tag, username, password) {
      const found = store.login(username, password)
      if (found === undefined) {
        reply(tag, "NO", "[AUTHENTICATIONFAILED] Invalid credentials")
        return
      }
      user = found
      reply(tag, "OK", `[CAPABILITY ${capabilities(isSecure)}] Logged in`)
    }

    function handle(tag, name, tokens) {
      const needsUser = ![
        "CAPABILITY",
        "NOOP",
        "LOGOUT",
        "STARTTLS",
        "ID",
        "LOGIN",
        "AUTHENTICATE",
      ].includes(name)
      if (needsUser && user === undefined) {
        reply(tag, "BAD", "log in first")
        return
      }
      const effective = name === "UID" ? (textOf(tokens[0]) ?? "").toUpperCase() : name
      const refusal = refusals.get(name === "UID" ? `UID ${effective}` : name)
      if (refusal !== undefined) {
        reply(tag, "NO", refusal)
        return
      }
      const needsSelected = [
        "FETCH",
        "STORE",
        "SEARCH",
        "COPY",
        "MOVE",
        "EXPUNGE",
        "CLOSE",
        "UNSELECT",
      ].includes(effective)
      if (needsSelected && selected === undefined) {
        reply(tag, "BAD", "select a mailbox first")
        return
      }
      if (["STORE", "MOVE", "EXPUNGE"].includes(effective) && selected?.readOnly) {
        reply(tag, "NO", "the mailbox is read-only")
        return
      }
      switch (name) {
        case "CAPABILITY":
          untagged(`CAPABILITY ${capabilities(isSecure)}`)
          return reply(tag, "OK", "CAPABILITY completed")
        case "NOOP":
          return reply(tag, "OK", "NOOP completed")
        case "LOGOUT":
          untagged("BYE logging out")
          reply(tag, "OK", "LOGOUT completed")
          socket.end()
          return
        case "STARTTLS":
          if (isSecure) return reply(tag, "BAD", "TLS is on already")
          if (plainLogin) return reply(tag, "BAD", "STARTTLS is not offered")
          return upgrade(tag)
        case "ID": {
          const list = Array.isArray(tokens[0]) ? tokens[0] : []
          const params = {}
          for (let at = 0; at + 1 < list.length; at += 2)
            params[textOf(list[at])] = textOf(list[at + 1])
          clientIds.push(params)
          untagged('ID ("name" "Fake Bridge" "version" "0")')
          return reply(tag, "OK", "ID completed")
        }
        case "LOGIN":
          if (!isSecure && !plainLogin) return reply(tag, "NO", "use STARTTLS first")
          return authenticated(tag, textOf(tokens[0]), textOf(tokens[1]))
        case "AUTHENTICATE": {
          if (!isSecure && !plainLogin) return reply(tag, "NO", "use STARTTLS first")
          if (textOf(tokens[0]).toUpperCase() !== "PLAIN") return reply(tag, "NO", "only PLAIN")
          const finish = (encoded) => {
            const [, username, password] = Buffer.from(encoded, "base64")
              .toString("utf8")
              .split("\0")
            authenticated(tag, username ?? "", password ?? "")
          }
          if (tokens[1] !== undefined) return finish(textOf(tokens[1]))
          reader.expectLine(finish)
          write("+ \r\n")
          return
        }
        case "LIST":
        case "LSUB":
          return listing(tag, tokens, name)
        case "STATUS":
          return status(tag, tokens)
        case "SELECT":
          return open(tag, tokens, false)
        case "EXAMINE":
          return open(tag, tokens, true)
        case "CLOSE":
        case "UNSELECT":
          if (name === "CLOSE" && !selected.readOnly) {
            selected.folder.entries = selected.folder.entries.filter((entry) => !entry.deleted)
          }
          selected = undefined
          return reply(tag, "OK", `${name} completed`)
        case "CREATE":
          return folderChange(
            tag,
            store.create(user, decodeMailboxName(textOf(tokens[0]))),
            "CREATE",
          )
        case "RENAME":
          return folderChange(
            tag,
            store.rename(
              user,
              decodeMailboxName(textOf(tokens[0])),
              decodeMailboxName(textOf(tokens[1])),
            ),
            "RENAME",
          )
        case "DELETE":
          return folderChange(
            tag,
            store.remove(user, decodeMailboxName(textOf(tokens[0]))),
            "DELETE",
          )
        case "SUBSCRIBE":
        case "UNSUBSCRIBE":
          return reply(tag, "OK", `${name} completed`)
        case "APPEND":
          return append(tag, tokens)
        case "EXPUNGE":
          expungeEntries(selected.folder.entries.filter((entry) => entry.deleted))
          return reply(tag, "OK", "EXPUNGE completed")
        case "SEARCH":
          untagged(["SEARCH", ...search(tokens, false)].join(" "))
          return reply(tag, "OK", "SEARCH completed")
        case "FETCH":
          return fetch(tag, tokens, false)
        case "STORE":
          return storeFlags(tag, tokens, false)
        case "COPY":
          return copyTo(tag, tokens, false, false)
        case "MOVE":
          return copyTo(tag, tokens, false, true)
        case "UID": {
          const sub = textOf(tokens[0]).toUpperCase()
          const rest = tokens.slice(1)
          if (sub === "SEARCH") {
            untagged(["SEARCH", ...search(rest, true)].join(" "))
            return reply(tag, "OK", "SEARCH completed")
          }
          if (sub === "FETCH") return fetch(tag, rest, true)
          if (sub === "STORE") return storeFlags(tag, rest, true)
          if (sub === "COPY") return copyTo(tag, rest, true, false)
          if (sub === "MOVE") return copyTo(tag, rest, true, true)
          if (sub === "EXPUNGE" && !missing.has("UIDPLUS")) {
            const chosen = new Set(targets(textOf(rest[0]), true).map((item) => item.entry))
            expungeEntries(
              selected.folder.entries.filter((entry) => entry.deleted && chosen.has(entry)),
            )
            return reply(tag, "OK", "UID EXPUNGE completed")
          }
          return reply(tag, "BAD", `unknown UID command ${sub}`)
        }
        default:
          return reply(tag, "BAD", `unknown command ${name}`)
      }
    }

    const reader = createLineReader((parts) => {
      const tokens = tokenize(parts)
      const tag = textOf(tokens[0]) ?? "*"
      const name = (textOf(tokens[1]) ?? "").toUpperCase()
      const sub = name === "UID" ? ` ${(textOf(tokens[2]) ?? "").toUpperCase()}` : ""
      commands.push({
        user: user?.username,
        command: `${name}${sub}`,
        folder: selected?.folder.path,
      })
      try {
        handle(tag, name, tokens.slice(2))
      } catch (error) {
        reply(tag, "BAD", error instanceof Error ? error.message : String(error))
      }
    })
    socket.on("data", (chunk) => reader.push(chunk, write))
    socket.on("error", () => socket.destroy())
    write(`* OK [CAPABILITY ${capabilities(isSecure)}] Fake Bridge IMAP ready\r\n`)
  }

  const server =
    mode === "implicit"
      ? tls.createServer({ cert: certificate, key }, (socket) => session(socket, true))
      : net.createServer((socket) => session(socket, false))

  return {
    clientIds,
    commands,
    refuse(command, text) {
      refusals.set(command, text)
    },
    allow(command) {
      refusals.delete(command)
    },
    listen(port = 0, host = "127.0.0.1") {
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server.address().port))
      })
    },
    close() {
      for (const socket of sockets) socket.destroy()
      return new Promise((resolve) => server.close(() => resolve()))
    },
  }
}
