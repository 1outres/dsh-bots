import net from "node:net"
import tls from "node:tls"
import { addressesIn, headerFields, rewriteHeaders, splitMessage } from "./protocol.js"

const CRLF = "\r\n"

function sentCopy(raw, recipients) {
  const fields = headerFields(raw)
  const shown = new Set(
    fields
      .filter((field) => field.name === "to" || field.name === "cc")
      .flatMap((field) => addressesIn(field.value)),
  )
  const hidden = recipients.filter((address) => !shown.has(address.toLowerCase()))
  if (hidden.length === 0) return raw
  const { header, body } = splitMessage(raw)
  const head = header.toString("utf8").replace(/\r\n\r\n$/, "")
  return Buffer.concat([Buffer.from(`${head}\r\nBcc: ${hidden.join(", ")}\r\n\r\n`), body])
}

export function createFakeSmtp(options) {
  const { store, certificate, key } = options
  const mode = options.tls ?? "starttls"
  const savesSent = options.savesSent ?? "Sent"
  const plainLogin = mode === "none"
  const context = tls.createSecureContext({ cert: certificate, key })
  const sockets = new Set()

  function session(initial, secure) {
    let socket = initial
    let isSecure = secure
    let user
    let from
    let recipients = []
    let buffer = Buffer.alloc(0)
    let data
    let pendingAuth = false
    sockets.add(socket)
    socket.setNoDelay(true)
    const write = (code, lines) => {
      const list = Array.isArray(lines) ? lines : [lines]
      socket.write(
        list.map((line, at) => `${code}${at === list.length - 1 ? " " : "-"}${line}`).join(CRLF) +
          CRLF,
      )
    }

    function finishMessage(raw) {
      const message = raw.toString("utf8").replace(/\r\n\.\./g, "\r\n.")
      const bytes = Buffer.from(message, "utf8")
      const fromHeader = headerFields(bytes).filter((field) => field.name === "from")
      const own = new Set(user.addresses.map((address) => address.toLowerCase()))
      const fromAddresses = fromHeader.flatMap((field) => addressesIn(field.value))
      if (fromHeader.length !== 1 || fromAddresses.length !== 1 || !own.has(fromAddresses[0])) {
        from = undefined
        recipients = []
        return write(554, "the From header is not an address of this account")
      }
      const submission = {
        username: user.username,
        from,
        recipients: [...recipients],
        raw: message,
      }
      if (savesSent !== false) {
        const folder = user.folders.get(savesSent)
        const copy = sentCopy(bytes, recipients)
        const marked = store.proton
          ? rewriteHeaders(copy, {
              drop: (name) => name.startsWith("x-pm-"),
              prepend: ["X-Pm-Origin: internal", "X-Pm-Content-Encryption: on-compose"],
            })
          : copy
        const entry = store.append(user, folder, marked, ["\\Seen"])
        if (recipients.some((address) => own.has(address.toLowerCase()))) {
          store.link(user, user.folders.get("INBOX"), entry.message)
        }
      }
      store.sendsDrafts(user, bytes)
      store.submitted(submission)
      from = undefined
      recipients = []
      write(250, "OK queued")
    }

    function login(encoded) {
      const [, username, password] = Buffer.from(encoded, "base64").toString("utf8").split("\0")
      const found = store.login(username ?? "", password ?? "")
      if (found === undefined) return write(535, "5.7.8 Authentication failed")
      user = found
      write(235, "2.7.0 Authentication successful")
    }

    function command(line) {
      if (pendingAuth) {
        pendingAuth = false
        return login(line.trim())
      }
      const [verb = "", ...rest] = line.split(" ")
      const argument = rest.join(" ")
      switch (verb.toUpperCase()) {
        case "EHLO":
        case "HELO":
          return write(250, [
            "fake-bridge",
            ...(isSecure || plainLogin ? [] : ["STARTTLS"]),
            "AUTH PLAIN",
            "8BITMIME",
            "SIZE 26214400",
          ])
        case "STARTTLS": {
          if (isSecure) return write(503, "TLS is on already")
          if (plainLogin) return write(502, "STARTTLS is not offered")
          write(220, "Ready to start TLS")
          const plain = socket
          plain.removeAllListeners("data")
          const secureSocket = new tls.TLSSocket(plain, { isServer: true, secureContext: context })
          sockets.add(secureSocket)
          socket = secureSocket
          isSecure = true
          secureSocket.on("data", receive)
          secureSocket.on("error", () => secureSocket.destroy())
          return
        }
        case "AUTH": {
          if (!isSecure && !plainLogin) return write(530, "use STARTTLS first")
          const [method = "", initial] = argument.split(" ")
          if (method.toUpperCase() !== "PLAIN") return write(504, "only PLAIN")
          if (initial !== undefined && initial !== "") return login(initial)
          pendingAuth = true
          return socket.write(`334 ${CRLF}`)
        }
        case "MAIL": {
          if (user === undefined) return write(530, "authenticate first")
          const address = /FROM:\s*<([^>]*)>/i.exec(argument)?.[1] ?? ""
          if (!user.addresses.some((own) => own.toLowerCase() === address.toLowerCase())) {
            return write(550, `${address} is not an address of this account`)
          }
          from = address
          recipients = []
          return write(250, "OK")
        }
        case "RCPT": {
          if (from === undefined) return write(503, "MAIL first")
          const address = /TO:\s*<([^>]*)>/i.exec(argument)?.[1] ?? ""
          if (/@rejected\./i.test(address)) return write(550, `${address} is refused`)
          recipients.push(address)
          return write(250, "OK")
        }
        case "DATA":
          if (recipients.length === 0) return write(503, "RCPT first")
          data = Buffer.alloc(0)
          return write(354, "End data with <CR><LF>.<CR><LF>")
        case "RSET":
          from = undefined
          recipients = []
          return write(250, "OK")
        case "NOOP":
          return write(250, "OK")
        case "QUIT":
          write(221, "Bye")
          return socket.end()
        default:
          return write(502, "unknown command")
      }
    }

    function receive(chunk) {
      buffer = Buffer.concat([buffer, chunk])
      for (;;) {
        if (data !== undefined) {
          const joined = Buffer.concat([data, buffer])
          const end = joined.indexOf("\r\n.\r\n")
          if (end < 0) {
            data = joined
            buffer = Buffer.alloc(0)
            return
          }
          const raw = joined.subarray(0, end + 2)
          buffer = joined.subarray(end + 5)
          data = undefined
          finishMessage(raw)
          continue
        }
        const end = buffer.indexOf(CRLF)
        if (end < 0) return
        const line = buffer.subarray(0, end).toString("utf8")
        buffer = buffer.subarray(end + 2)
        command(line)
      }
    }

    socket.on("data", receive)
    socket.on("error", () => socket.destroy())
    write(220, "fake-bridge ESMTP ready")
  }

  const server =
    mode === "implicit"
      ? tls.createServer({ cert: certificate, key }, (socket) => session(socket, true))
      : net.createServer((socket) => session(socket, false))

  return {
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
