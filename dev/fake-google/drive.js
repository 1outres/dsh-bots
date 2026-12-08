import { randomBytes } from "node:crypto"

export const FOLDER_MIME = "application/vnd.google-apps.folder"
export const DOCUMENT_MIME = "application/vnd.google-apps.document"
export const SPREADSHEET_MIME = "application/vnd.google-apps.spreadsheet"
export const PRESENTATION_MIME = "application/vnd.google-apps.presentation"

const GOOGLE_PREFIX = "application/vnd.google-apps."

const domainOf = (email) => email.slice(email.lastIndexOf("@") + 1)

const unquote = (value) => value.replace(/\\'/g, "'").replace(/\\\\/g, "\\")

const splitClauses = (query) => {
  const clauses = []
  let current = ""
  let quoted = false
  for (let index = 0; index < query.length; index += 1) {
    const char = query[index]
    if (quoted && char === "\\") {
      current += char + (query[index + 1] ?? "")
      index += 1
      continue
    }
    if (char === "'") quoted = !quoted
    if (!quoted && query.startsWith(" and ", index)) {
      clauses.push(current)
      current = ""
      index += 4
      continue
    }
    current += char
  }
  if (current.trim() !== "") clauses.push(current)
  return clauses.map((clause) => clause.trim())
}

export function createFakeDrive(options = {}) {
  const files = new Map()
  const drives = new Map()
  const uploads = new Map()
  const rootIds = new Map()
  let counter = 0
  const id = (prefix) => `${prefix}${(++counter).toString(36)}${randomBytes(3).toString("hex")}`
  const now = () => new Date().toISOString()

  const rootIdOf = (email) => {
    if (!rootIds.has(email)) rootIds.set(email, id("0AJ"))
    return rootIds.get(email)
  }

  const resolveParent = (email, parentId) => (parentId === "root" ? rootIdOf(email) : parentId)

  const rootOf = (account) => ({
    id: rootIdOf(account.email),
    name: "My Drive",
    mimeType: FOLDER_MIME,
    owner: account.email,
    ownerName: account.name,
    driveId: undefined,
    createdTime: now(),
    modifiedTime: now(),
    lastModifyingUser: account.email,
    version: 1,
    trashed: false,
    content: undefined,
    text: undefined,
    sheets: undefined,
    permissions: [],
    root: true,
  })

  const isShared = (file) =>
    file.permissions.some((permission) => permission.type !== "user" || permission.role !== "owner")

  const permissionFor = (account, file) =>
    file.permissions.find(
      (permission) => permission.type === "user" && permission.emailAddress === account.email,
    )

  const edits = (account, file) => {
    if (file.root === true) return false
    if (file.owner === account.email) return true
    const permission = permissionFor(account, file)
    return permission !== undefined && (permission.role === "writer" || permission.role === "owner")
  }

  const ownsDrive = (account, driveId) => drives.get(driveId)?.owner === account.email

  const sees = (account, file) => {
    if (file.root === true) return file.owner === account.email
    if (file.owner === account.email) return true
    if (permissionFor(account, file) !== undefined) return true
    if (file.driveId !== undefined && ownsDrive(account, file.driveId)) return true
    return file.permissions.some(
      (permission) =>
        permission.type === "anyone" ||
        (permission.type === "domain" && permission.domain === domainOf(account.email)),
    )
  }

  const permissionResource = (permission) => ({
    kind: "drive#permission",
    id: permission.id,
    type: permission.type,
    role: permission.role,
    ...(permission.emailAddress === undefined ? {} : { emailAddress: permission.emailAddress }),
    ...(permission.domain === undefined ? {} : { domain: permission.domain }),
    ...(permission.displayName === undefined ? {} : { displayName: permission.displayName }),
  })

  const resource = (account, file) => ({
    kind: "drive#file",
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    ...(file.content === undefined ? {} : { size: String(file.content.length) }),
    createdTime: file.createdTime,
    modifiedTime: file.modifiedTime,
    version: String(file.version),
    owners: [{ kind: "drive#user", emailAddress: file.owner, displayName: file.ownerName }],
    lastModifyingUser: { kind: "drive#user", emailAddress: file.lastModifyingUser },
    ...(file.parents === undefined ? {} : { parents: [...file.parents] }),
    ...(file.unknown === true
      ? {}
      : {
          ...(file.driveId === undefined ? {} : { driveId: file.driveId }),
          ownedByMe: file.owner === account.email,
          shared: isShared(file),
        }),
    trashed: file.trashed,
    capabilities: {
      canEdit: edits(account, file),
      canRename: edits(account, file),
      canShare: edits(account, file),
      canTrash: edits(account, file),
      canAddChildren: file.mimeType === FOLDER_MIME && edits(account, file),
    },
    webViewLink: `https://drive.fake.google/file/d/${file.id}/view`,
    ...(file.permissions.length === 0
      ? {}
      : { permissions: file.permissions.map(permissionResource) }),
  })

  const bump = (file) => {
    file.version += 1
    file.modifiedTime = now()
  }

  const createFile = (account, spec) => {
    const file = {
      id: id("f"),
      name: spec.name,
      mimeType: spec.mimeType ?? "text/plain",
      owner: account.email,
      ownerName: account.name,
      ...(spec.missingParents === true
        ? {}
        : {
            parents: [...(spec.parents ?? ["root"])].map((parent) =>
              resolveParent(account.email, parent),
            ),
          }),
      driveId: spec.driveId,
      createdTime: now(),
      modifiedTime: now(),
      lastModifyingUser: account.email,
      version: 1,
      trashed: false,
      content: spec.content === undefined ? undefined : Buffer.from(spec.content),
      text: spec.text,
      sheets: spec.sheets,
      unknown: spec.unknown === true,
      permissions: [
        {
          id: id("perm"),
          type: "user",
          role: "owner",
          emailAddress: account.email,
          displayName: account.name,
        },
      ],
    }
    files.set(file.id, file)
    return file
  }

  const addPermission = (file, permission) => {
    const created = {
      id: id("perm"),
      type: permission.type,
      role: permission.role,
      ...(permission.emailAddress === undefined ? {} : { emailAddress: permission.emailAddress }),
      ...(permission.domain === undefined ? {} : { domain: permission.domain }),
      ...(permission.displayName === undefined ? {} : { displayName: permission.displayName }),
    }
    file.permissions.push(created)
    return created
  }

  const fileOf = (fileId) => (fileId === "root" ? undefined : files.get(fileId))

  const driveFolderOf = (account, driveId) => {
    const drive = drives.get(driveId)
    if (drive === undefined || drive.owner !== account.email) return undefined
    return {
      id: drive.id,
      name: drive.name,
      mimeType: FOLDER_MIME,
      owner: drive.owner,
      ownerName: undefined,
      driveId: drive.id,
      createdTime: now(),
      modifiedTime: now(),
      lastModifyingUser: drive.owner,
      version: 1,
      trashed: false,
      content: undefined,
      text: undefined,
      sheets: undefined,
      permissions: [],
    }
  }

  const visibleFiles = (account, fileId) => {
    if (fileId === "root" || fileId === rootIdOf(account.email)) return rootOf(account)
    const file = fileOf(fileId)
    if (file !== undefined) return sees(account, file) ? file : undefined
    return driveFolderOf(account, fileId)
  }

  const textOf = (file) =>
    [file.name, file.text ?? "", file.content?.toString("utf8") ?? ""].join(" ").toLowerCase()

  const matches = (account, file, clause) => {
    const flag = /^(\w+) (=|!=) (true|false)$/.exec(clause)
    if (flag !== null) {
      const [, field, operator, raw] = flag
      const actual =
        field === "trashed" ? String(file.trashed) : field === "starred" ? "false" : undefined
      if (actual === undefined) throw new Error(`the fake Drive cannot compare ${field}`)
      return operator === "=" ? actual === raw : actual !== raw
    }
    const equality = /^(\w+) (=|!=) '(.*)'$/.exec(clause)
    if (equality !== null) {
      const [, field, operator, raw] = equality
      const value = unquote(raw)
      const actual =
        field === "mimeType"
          ? file.mimeType
          : field === "trashed"
            ? String(file.trashed)
            : field === "starred"
              ? "false"
              : field === "name"
                ? file.name
                : undefined
      if (actual === undefined) throw new Error(`the fake Drive cannot compare ${field}`)
      return operator === "=" ? actual === value : actual !== value
    }
    const contains = /^(\w+) contains '(.*)'$/.exec(clause)
    if (contains !== null) {
      const [, field, raw] = contains
      const value = unquote(raw).toLowerCase()
      if (field === "name") return file.name.toLowerCase().includes(value)
      if (field === "fullText") return textOf(file).includes(value)
      throw new Error(`the fake Drive cannot search ${field}`)
    }
    const parents = /^'(.*)' in parents$/.exec(clause)
    if (parents !== null) {
      return file.parents.includes(resolveParent(account.email, unquote(parents[1])))
    }
    const owners = /^'me' in owners$/.exec(clause)
    if (owners !== null) return file.owner === account.email
    const later = /^(\w+) > '(.*)'$/.exec(clause)
    if (later !== null && later[1] === "modifiedTime") {
      return Date.parse(file.modifiedTime) > Date.parse(unquote(later[2]))
    }
    if (later !== null && later[1] === "createdTime") {
      return Date.parse(file.createdTime) > Date.parse(unquote(later[2]))
    }
    throw new Error(`the fake Drive cannot read the condition ${clause}`)
  }

  const matchesQuery = (account, file, query) =>
    splitClauses(query ?? "").every((clause) => matches(account, file, clause))

  const pageOf = (items, params) => {
    const size = Number(params.get("pageSize") ?? 100)
    const from = Number(params.get("pageToken") ?? 0)
    const page = items.slice(from, from + size)
    return {
      page,
      ...(from + size < items.length ? { nextPageToken: String(from + size) } : {}),
    }
  }

  const listQueryOf = (account, params) => {
    const corpora = params.get("corpora") ?? "user"
    const fromAllDrives = params.get("includeItemsFromAllDrives") === "true"
    const range =
      corpora === "user" || (corpora === "allDrives" && !fromAllDrives)
        ? [...files.values()].filter((file) => file.driveId === undefined)
        : [...files.values()]
    return range.filter((file) => sees(account, file))
  }

  const exportBytes = (file, mimeType) => {
    if (!file.mimeType.startsWith(GOOGLE_PREFIX)) {
      throw new Error(`the fake Drive cannot export ${file.mimeType}`)
    }
    switch (mimeType) {
      case "text/markdown":
      case "text/plain":
        return Buffer.from(file.text ?? "")
      case "text/html":
        return Buffer.from(`<html><body><pre>${file.text ?? ""}</pre></body></html>`)
      case "text/csv":
        return Buffer.from(csvOf(file.sheets?.[0]?.values ?? []))
      default:
        return Buffer.from(`%FAKE ${file.mimeType} as ${mimeType}: ${file.name}`)
    }
  }

  const csvOf = (values) =>
    values
      .map((row) =>
        row.map((cell) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell)).join(","),
      )
      .join("\n")

  const valuesOf = (file, range) => {
    const [sheetPart, cells] = range.includes("!") ? range.split("!") : [undefined, range]
    const title =
      sheetPart === undefined
        ? file.sheets[0].title
        : sheetPart.replace(/^'/, "").replace(/'$/, "").replace(/''/g, "'")
    const sheet = file.sheets.find((entry) => entry.title === title)
    if (sheet === undefined) return undefined
    if (cells === undefined || cells === "") return sheet.values
    const bounds = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(cells)
    if (bounds === null) return undefined
    const column = (letters) =>
      [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
    const from = { row: Number(bounds[2]) - 1, column: column(bounds[1]) }
    const to = {
      row: bounds[4] === undefined ? from.row : Number(bounds[4]) - 1,
      column: bounds[3] === undefined ? sheet.values[0].length - 1 : column(bounds[3]),
    }
    return sheet.values.slice(from.row, to.row + 1).map((row) => {
      const cells = row.slice(from.column, to.column + 1)
      while (cells.length < to.column - from.column + 1) cells.push("")
      return cells
    })
  }

  const applyMedia = (file, media) => {
    if (file.mimeType.startsWith(GOOGLE_PREFIX)) {
      const text = media.data.toString("utf8")
      file.text = text
      if (file.mimeType === SPREADSHEET_MIME) {
        const lines = text.split(/\r?\n/).filter((line) => line !== "")
        file.sheets = [{ title: "Sheet1", values: lines.map((line) => line.split(",")) }]
      }
      return
    }
    file.content = Buffer.from(media.data)
  }

  const multipartParts = (body, contentType) => {
    const boundary = /boundary="?([^;"]+)"?/.exec(contentType)?.[1]
    if (boundary === undefined) return []
    return body
      .toString("binary")
      .split(`--${boundary}`)
      .slice(1, -1)
      .map((part) => {
        const start = part.indexOf("\r\n\r\n")
        return Buffer.from(part.slice(start + 4).replace(/\r\n$/, ""), "binary")
      })
  }

  const createFrom = (account, metadata, media) => {
    const parents = (metadata.parents ?? ["root"]).map((parent) =>
      resolveParent(account.email, parent),
    )
    for (const parent of parents) {
      const folder = visibleFiles(account, parent)
      if (folder === undefined) throw new Error(`the fake Drive has no folder ${parent}`)
      if (folder.mimeType !== FOLDER_MIME) throw new Error(`${parent} is not a folder`)
    }
    const file = createFile(account, {
      name: metadata.name,
      mimeType: metadata.mimeType ?? "application/octet-stream",
      parents,
      ...(metadata.driveId === undefined ? {} : { driveId: metadata.driveId }),
      description: metadata.description,
    })
    if (media !== undefined) applyMedia(file, media)
    return file
  }

  const updateFrom = (file, metadata, params) => {
    if (metadata.name !== undefined) file.name = metadata.name
    if (metadata.trashed !== undefined) file.trashed = metadata.trashed
    if (metadata.mimeType !== undefined) file.mimeType = metadata.mimeType
    if (metadata.description !== undefined) file.description = metadata.description
    const added = (params.getAll("addParents").join(",") || "")
      .split(",")
      .filter(Boolean)
      .map((parent) => resolveParent(file.owner, parent))
    const removed = (params.getAll("removeParents").join(",") || "")
      .split(",")
      .filter(Boolean)
      .map((parent) => resolveParent(file.owner, parent))
    if (added.length > 0 || removed.length > 0) {
      const parents = new Set(file.parents)
      for (const parent of added) parents.add(parent)
      for (const parent of removed) parents.delete(parent)
      if (parents.size === 0) throw new Error("a file needs a parent")
      file.parents = [...parents]
    }
    bump(file)
    return file
  }

  const handleUpload = (account, rest, method, body, req, url, res, json, fail) => {
    const params = url.searchParams
    const type = params.get("uploadType")
    const segments = rest.split("/").map(decodeURIComponent)
    const origin = `http://${req.headers.host}`
    if (type === "resumable") {
      if (method === "POST" || method === "PATCH") {
        const fileId = segments[1]
        if (fileId !== undefined) {
          const target = visibleFiles(account, fileId)
          if (target === undefined) return fail(res, 404, "File not found")
          if (!edits(account, target))
            return fail(res, 403, "The user has not granted write access")
        }
        const uploadId = id("upload-")
        uploads.set(uploadId, {
          email: account.email,
          fileId,
          metadata: body.length === 0 ? {} : JSON.parse(body.toString("utf8")),
        })
        res.writeHead(200, {
          location: `${origin}${url.pathname}?uploadType=resumable&upload_id=${uploadId}`,
        })
        return res.end()
      }
      if (method === "PUT") {
        const uploadId = params.get("upload_id")
        const pending = uploads.get(uploadId)
        if (pending === undefined) return fail(res, 404, "no such upload")
        uploads.delete(uploadId)
        const owner = account ?? options.accountOf?.(pending.email)
        if (owner === undefined) return fail(res, 404, "no such account")
        const media = {
          data: body,
          mediaType: req.headers["content-type"] ?? "application/octet-stream",
        }
        if (pending.fileId === undefined) {
          const created = createFrom(owner, pending.metadata, media)
          return json(res, 200, resource(owner, created))
        }
        const target = visibleFiles(owner, pending.fileId)
        if (target === undefined) return fail(res, 404, "File not found")
        if (Object.keys(pending.metadata).length > 0) updateFrom(target, pending.metadata, params)
        applyMedia(target, media)
        bump(target)
        return json(res, 200, resource(owner, target))
      }
      return fail(res, 405, "Method not allowed")
    }
    if (type === "multipart") {
      const [metadata, media] = multipartParts(body, req.headers["content-type"] ?? "")
      const input = JSON.parse(metadata?.toString("utf8") ?? "{}")
      const created = createFrom(account, input, media === undefined ? undefined : { data: media })
      return json(res, 200, resource(account, created))
    }
    return fail(res, 400, "unsupported upload type")
  }

  const handle = (account, rest, method, body, req, url, res, json, fail) => {
    const params = url.searchParams
    const segments = rest.split("/").map(decodeURIComponent)
    const data = () => (body.length === 0 ? {} : JSON.parse(body.toString("utf8")))
    if (rest === "drives" && method === "GET") {
      return json(res, 200, {
        drives: [...drives.values()]
          .filter((drive) => drive.owner === account.email)
          .map((drive) => ({ kind: "drive#drive", id: drive.id, name: drive.name })),
      })
    }
    if (segments[0] === "files") {
      const fileId = segments[1]
      if (fileId === undefined && method === "GET") {
        const found = listQueryOf(account, params)
          .filter((file) => matchesQuery(account, file, params.get("q")))
          .sort((left, right) => left.name.localeCompare(right.name))
        const { page, nextPageToken } = pageOf(found, params)
        return json(res, 200, {
          kind: "drive#fileList",
          files: page.map((file) => resource(account, file)),
          ...(nextPageToken === undefined ? {} : { nextPageToken }),
        })
      }
      if (fileId === undefined && method === "POST") {
        const created = createFrom(account, data())
        return json(res, 200, resource(account, created))
      }
      const file = visibleFiles(account, fileId)
      if (file === undefined) return fail(res, 404, "File not found")
      if (segments[2] === "copy" && method === "POST") {
        const input = data()
        const copy = createFile(account, {
          name: input.name ?? file.name,
          mimeType: file.mimeType,
          parents: input.parents ?? file.parents,
          content: file.content,
          text: file.text,
          sheets: file.sheets,
        })
        return json(res, 200, resource(account, copy))
      }
      if (segments[2] === "export" && method === "GET") {
        if (!file.mimeType.startsWith(GOOGLE_PREFIX)) {
          return fail(res, 400, "Only Google formats are exported")
        }
        const bytes = exportBytes(file, params.get("mimeType") ?? "application/pdf")
        res.writeHead(200, { "content-type": params.get("mimeType") ?? "application/pdf" })
        return res.end(bytes)
      }
      if (segments[2] === "permissions") {
        return permissions(account, file, segments[3], method, data, req, res, json, fail)
      }
      if (method === "GET" && params.get("alt") === "media") {
        const bytes = file.content ?? Buffer.from(file.text ?? "")
        res.writeHead(200, { "content-type": file.mimeType })
        return res.end(bytes)
      }
      if (method === "GET") return json(res, 200, resource(account, file))
      if (method === "PATCH") {
        if (!edits(account, file)) return fail(res, 403, "The user has not granted write access")
        const updated = updateFrom(file, data(), params)
        return json(res, 200, resource(account, updated))
      }
      if (method === "DELETE") {
        if (!edits(account, file)) return fail(res, 403, "The user has not granted write access")
        files.delete(file.id)
        res.writeHead(204)
        return res.end()
      }
    }
    return fail(res, 404, `no Drive route ${method} ${rest}`)
  }

  const permissions = (account, file, permissionId, method, data, _req, res, json, fail) => {
    if (permissionId === undefined && method === "GET") {
      return json(res, 200, {
        kind: "drive#permissionList",
        permissions: file.permissions.map(permissionResource),
      })
    }
    if (permissionId === undefined && method === "POST") {
      if (!edits(account, file)) return fail(res, 403, "The user has not granted write access")
      const input = data()
      if (input.role === "owner" || input.role === "organizer") {
        return fail(res, 400, "The role owner cannot be made with a permission")
      }
      if (input.type === "user" && input.emailAddress === undefined) {
        return fail(res, 400, "a user permission needs an email address")
      }
      const created = addPermission(file, input)
      return json(res, 200, permissionResource(created))
    }
    const permission = file.permissions.find((entry) => entry.id === permissionId)
    if (permission === undefined) return fail(res, 404, "Permission not found")
    if (method === "PATCH") {
      if (!edits(account, file)) return fail(res, 403, "The user has not granted write access")
      const input = data()
      if (input.role === "owner" || input.role === "organizer") {
        return fail(res, 400, "The role owner cannot be made with a permission")
      }
      if (input.role !== undefined) permission.role = input.role
      return json(res, 200, permissionResource(permission))
    }
    if (method === "DELETE") {
      if (!edits(account, file)) return fail(res, 403, "The user has not granted write access")
      file.permissions = file.permissions.filter((entry) => entry.id !== permissionId)
      res.writeHead(204)
      return res.end()
    }
    return fail(res, 405, "Method not allowed")
  }

  const sheets = (account, rest, _url, res, json, fail) => {
    const segments = rest.split("/").map(decodeURIComponent)
    const file = visibleFiles(account, segments[0])
    if (file === undefined) return fail(res, 404, "Requested entity was not found.")
    if (file.mimeType !== SPREADSHEET_MIME) {
      return fail(res, 400, "This file is not a Google spreadsheet")
    }
    if (segments[1] === undefined) {
      return json(res, 200, {
        spreadsheetId: file.id,
        properties: { title: file.name },
        sheets: (file.sheets ?? []).map((sheet, index) => ({
          properties: {
            sheetId: index,
            title: sheet.title,
            index,
            sheetType: "GRID",
            gridProperties: { rowCount: sheet.values.length, columnCount: sheet.values[0].length },
          },
        })),
      })
    }
    if (segments[1] === "values" && segments[2] !== undefined) {
      const range = segments[2]
      const values = valuesOf(file, range)
      if (values === undefined) return fail(res, 400, `Unable to parse range: ${range}`)
      return json(res, 200, { range, majorDimension: "ROWS", values })
    }
    return fail(res, 404, `no Sheets route ${rest}`)
  }

  return {
    files,
    drives,
    createFile,
    rename(fileId, name) {
      const file = files.get(fileId)
      if (file === undefined) throw new Error(`no file ${fileId}`)
      file.name = name
      bump(file)
      return file
    },
    createDrive(account, name) {
      const drive = { id: id("0A"), name, owner: account.email }
      drives.set(drive.id, drive)
      return drive
    },
    share(fileId, permission) {
      const file = files.get(fileId)
      if (file === undefined) throw new Error(`no file ${fileId}`)
      return addPermission(file, permission)
    },
    resource,
    root(account) {
      return resource(account, rootOf(account))
    },
    visible(account, file) {
      return sees(account, file)
    },
    handle,
    handleUpload,
    sheets,
  }
}
