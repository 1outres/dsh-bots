import { addressesIn, headerFields, rewriteHeaders } from "./protocol.js"

export const BRIDGE_FOLDERS = [
  { path: "INBOX", attributes: ["\\Inbox"] },
  { path: "Sent", attributes: ["\\Sent"] },
  { path: "Drafts", attributes: ["\\Drafts"] },
  { path: "Archive", attributes: ["\\Archive"] },
  { path: "Spam", attributes: ["\\Junk"] },
  { path: "Trash", attributes: ["\\Trash"] },
  { path: "All Mail", attributes: ["\\All"] },
  { path: "Starred", attributes: ["\\Flagged"] },
  { path: "Folders", attributes: ["\\Noselect"] },
  { path: "Labels", attributes: ["\\Noselect"] },
]

export const DELIMITER = "/"
export const INTERNAL_ID = "X-Pm-Internal-Id"
export const INTERNAL_REFERENCE = "protonmail.internalid"
const PROTON_AUTHSERV_ID = "mail.protonmail.ch"
const DRAFT_DROPPED = ["in-reply-to", "references"]

function toBuffer(raw) {
  return Buffer.isBuffer(raw) ? raw : Buffer.from(raw instanceof Uint8Array ? raw : String(raw))
}

function fromDomainOf(raw) {
  const from = headerFields(raw).find((field) => field.name === "from")
  const address = addressesIn(from?.value ?? "")[0] ?? ""
  return address.slice(address.lastIndexOf("@") + 1)
}

export function createMailStore(options = {}) {
  const proton = (options.mode ?? "plain") === "proton"
  const allMail = options.allMail ?? "All Mail"
  const starred = options.starred ?? "Starred"
  const exclusive = options.exclusive ?? ["INBOX", "Archive", "Spam", "Trash"]
  const exclusivePrefix = options.exclusivePrefix ?? "Folders/"
  const destroying = options.destroying ?? ["Trash", "Drafts"]
  const creatable = options.creatable ?? ["Folders/", "Labels/"]
  const flat = options.flat ?? ["Labels/"]
  const users = new Map()
  const submissions = []
  const listeners = []
  let nextValidity = 100
  let nextKey = 1

  const userOf = (username) => {
    const user = users.get(username)
    if (user === undefined) throw new Error(`no user ${username}`)
    return user
  }

  const newFolder = (path, attributes) => ({
    path,
    attributes: [...attributes],
    uidValidity: nextValidity++,
    uidNext: 1,
    entries: [],
  })

  const selectable = (folder) => !folder.attributes.includes("\\Noselect")
  const isExclusive = (folder) =>
    proton && (exclusive.includes(folder.path) || folder.path.startsWith(exclusivePrefix))

  function addEntry(folder, message) {
    const existing = folder.entries.find((entry) => entry.message === message)
    if (existing !== undefined) return existing
    const entry = { uid: folder.uidNext, message, deleted: false }
    folder.uidNext += 1
    folder.entries.push(entry)
    return entry
  }

  function drop(folder, message) {
    folder.entries = folder.entries.filter((entry) => entry.message !== message)
  }

  function syncStarred(user, message) {
    const folder = user.folders.get(starred)
    if (!proton || folder === undefined) return
    if (message.flags.has("\\Flagged")) addEntry(folder, message)
    else drop(folder, message)
  }

  function place(user, folder, message) {
    if (isExclusive(folder)) {
      for (const other of user.folders.values()) {
        if (other !== folder && isExclusive(other)) drop(other, message)
      }
    }
    const entry = addEntry(folder, message)
    const all = user.folders.get(allMail)
    if (all !== undefined && folder !== all) addEntry(all, message)
    syncStarred(user, message)
    return entry
  }

  const isDrafts = (folder) => folder.attributes.includes("\\Drafts")

  function protonBytes(raw, id, draft) {
    if (!draft) {
      return rewriteHeaders(toBuffer(raw), {
        drop: (name) => name === INTERNAL_ID.toLowerCase(),
        prepend: [`${INTERNAL_ID}: ${id}`],
      })
    }
    return rewriteHeaders(toBuffer(raw), {
      drop: (name) => name.startsWith("x-pm-") || DRAFT_DROPPED.includes(name),
      prepend: [
        `${INTERNAL_ID}: ${id}`,
        `References: <${id}@${INTERNAL_REFERENCE}>`,
        "X-Pm-Origin: internal",
        "X-Pm-Content-Encryption: on-compose",
      ],
    })
  }

  function newMessage(raw, flags, internalDate, draft = false) {
    const key = nextKey++
    const bytes = proton ? protonBytes(raw, `fake-${key}==`, draft) : toBuffer(raw)
    return { key, raw: bytes, flags: new Set(flags), internalDate: internalDate ?? new Date() }
  }

  function internalIdOf(message) {
    const field = headerFields(message.raw).find((item) => item.name === INTERNAL_ID.toLowerCase())
    return field?.value
  }

  function destroy(user, message) {
    for (const folder of user.folders.values()) drop(folder, message)
  }

  function checkName(path) {
    if (path === "" || path.startsWith(DELIMITER) || path.endsWith(DELIMITER)) {
      return "the name is not valid"
    }
    const prefix = creatable.find((item) => path.startsWith(item) && path.length > item.length)
    if (prefix === undefined) return `only folders under ${creatable.join(" or ")} can be made`
    if (flat.includes(prefix) && path.slice(prefix.length).includes(DELIMITER)) {
      return "labels cannot be nested"
    }
    return undefined
  }

  function deliver(username, raw, deliverOptions = {}) {
    const user = userOf(username)
    const folder = user.folders.get(deliverOptions.folder ?? "INBOX")
    if (folder === undefined) throw new Error(`no folder ${deliverOptions.folder}`)
    const entry = place(
      user,
      folder,
      newMessage(raw, deliverOptions.flags ?? [], deliverOptions.internalDate),
    )
    return { folder: folder.path, uidValidity: folder.uidValidity, uid: entry.uid }
  }

  const withoutProtonHeaders = (raw, prepend) =>
    rewriteHeaders(toBuffer(raw), {
      drop: (name, value) =>
        name.startsWith("x-pm-") ||
        (name === "authentication-results" &&
          value.split(";")[0]?.trim().toLowerCase() === PROTON_AUTHSERV_ID),
      prepend,
    })

  return {
    proton,
    allMail,
    submissions,
    onSubmission(listener) {
      listeners.push(listener)
    },
    submitted(submission) {
      submissions.push(submission)
      for (const listener of listeners) listener(submission)
    },
    rewrite(username, path, uid, raw) {
      const entry = userOf(username)
        .folders.get(path)
        ?.entries.find((item) => item.uid === uid)
      if (entry === undefined) throw new Error(`no message ${uid} in ${path}`)
      entry.message.raw = toBuffer(raw)
    },
    destroyMessage(username, path, uid) {
      const user = userOf(username)
      const folder = user.folders.get(path)
      const entry = folder?.entries.find((item) => item.uid === uid)
      if (entry === undefined) throw new Error(`no message ${uid} in ${path}`)
      destroy(user, entry.message)
    },
    addUser({ username, password, addresses }) {
      const folders = new Map()
      for (const folder of options.folders ?? BRIDGE_FOLDERS) {
        folders.set(folder.path, newFolder(folder.path, folder.attributes))
      }
      users.set(username, { username, password, addresses: [...addresses], folders })
    },
    login(username, password) {
      const user = users.get(username)
      return user !== undefined && user.password === password ? user : undefined
    },
    userOf,
    folderOf(username, path) {
      return userOf(username).folders.get(path)
    },
    selectable,
    deliver,
    deliverExternal(username, raw, deliverOptions = {}) {
      const dmarc = deliverOptions.dmarc ?? "pass"
      const domain = fromDomainOf(toBuffer(raw))
      return deliver(
        username,
        withoutProtonHeaders(raw, [
          `Authentication-Results: ${PROTON_AUTHSERV_ID}; dmarc=${dmarc} (p=quarantine dis=none) header.from=${domain}`,
          `Authentication-Results: ${PROTON_AUTHSERV_ID}; spf=pass smtp.mailfrom=${domain}`,
          "X-Pm-Origin: external",
          "X-Pm-Content-Encryption: on-delivery",
        ]),
        deliverOptions,
      )
    },
    deliverInternal(username, raw, deliverOptions = {}) {
      return deliver(
        username,
        withoutProtonHeaders(raw, ["X-Pm-Origin: internal", "X-Pm-Content-Encryption: end-to-end"]),
        deliverOptions,
      )
    },
    append(user, folder, raw, flags, internalDate) {
      return place(user, folder, newMessage(raw, flags, internalDate, isDrafts(folder)))
    },
    sendsDrafts(user, raw) {
      if (!proton) return
      const references = headerFields(toBuffer(raw))
        .filter((field) => field.name === "references")
        .flatMap((field) => field.value.split(/\s+/))
      const ids = new Set(
        references.flatMap((reference) => {
          const match = /^<(.+)@([^@>]+)>$/.exec(reference)
          return match !== null && match[2] === INTERNAL_REFERENCE ? [match[1]] : []
        }),
      )
      for (const folder of user.folders.values()) {
        if (!isDrafts(folder)) continue
        for (const entry of [...folder.entries]) {
          if (ids.has(internalIdOf(entry.message))) destroy(user, entry.message)
        }
      }
    },
    link(user, folder, message) {
      return place(user, folder, message)
    },
    unlink(folder, entries) {
      for (const entry of entries) drop(folder, entry.message)
    },
    flagsChanged(user, message) {
      syncStarred(user, message)
    },
    expunge(user, folder, entries) {
      for (const entry of entries) {
        if (proton && destroying.includes(folder.path)) {
          destroy(user, entry.message)
        } else {
          drop(folder, entry.message)
        }
      }
    },
    resetUidValidity(username, path) {
      const folder = userOf(username).folders.get(path)
      if (folder === undefined) throw new Error(`no folder ${path}`)
      folder.uidValidity = nextValidity++
      folder.uidNext = 1
      for (const entry of folder.entries) {
        entry.uid = folder.uidNext
        folder.uidNext += 1
      }
      return folder.uidValidity
    },
    list(username, path) {
      const folder = userOf(username).folders.get(path)
      if (folder === undefined) throw new Error(`no folder ${path}`)
      return folder.entries.map((entry) => ({
        uid: entry.uid,
        flags: [...entry.message.flags],
        raw: entry.message.raw.toString("utf8"),
        internalDate: entry.message.internalDate,
        key: entry.message.key,
      }))
    },
    status(username, path) {
      const folder = userOf(username).folders.get(path)
      if (folder === undefined) throw new Error(`no folder ${path}`)
      return { uidValidity: folder.uidValidity, uidNext: folder.uidNext }
    },
    checkName,
    create(user, path) {
      const problem = checkName(path)
      if (problem !== undefined) return problem
      if (user.folders.has(path)) return "the folder exists already"
      const parts = path.split(DELIMITER)
      for (let end = 1; end <= parts.length; end += 1) {
        const parent = parts.slice(0, end).join(DELIMITER)
        if (!user.folders.has(parent)) user.folders.set(parent, newFolder(parent, []))
      }
      return undefined
    },
    rename(user, from, to) {
      if (!user.folders.has(from)) return "no such folder"
      const problem = checkName(from) ?? checkName(to)
      if (problem !== undefined) return problem
      if (user.folders.has(to)) return "the folder exists already"
      for (const [path, folder] of [...user.folders]) {
        if (path !== from && !path.startsWith(`${from}${DELIMITER}`)) continue
        user.folders.delete(path)
        folder.path = to + path.slice(from.length)
        user.folders.set(folder.path, folder)
      }
      return undefined
    },
    remove(user, path) {
      if (!user.folders.has(path)) return "no such folder"
      const problem = checkName(path)
      if (problem !== undefined) return problem
      for (const key of [...user.folders.keys()]) {
        if (key === path || key.startsWith(`${path}${DELIMITER}`)) user.folders.delete(key)
      }
      return undefined
    },
  }
}
