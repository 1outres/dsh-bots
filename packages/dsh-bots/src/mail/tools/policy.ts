export type SelfReferencePolicy =
  | { readonly kind: "none" }
  | { readonly kind: "stable-id"; readonly domain: string }

export interface FolderPolicy {
  readonly inbox: string
  readonly sent: string
  readonly drafts: string
  readonly trash: string
  readonly spam: string
  readonly archive: string
  readonly allMail: string
  readonly labelPrefix: string
  readonly folderPrefix: string
  readonly stableIdHeader: string
  readonly selfReference: SelfReferencePolicy
  readonly sentCopy: "server-saves" | "client-appends"
}

export interface MailService {
  readonly id: string
  readonly name: string
}

export type FolderKind =
  | "inbox"
  | "sent"
  | "drafts"
  | "trash"
  | "spam"
  | "archive"
  | "all mail"
  | "folder"
  | "label"
  | "other"

export interface FolderPlace {
  readonly kind: FolderKind
  readonly name?: string
}

const SYSTEM: readonly (readonly [keyof FolderPolicy, FolderKind])[] = [
  ["inbox", "inbox"],
  ["sent", "sent"],
  ["drafts", "drafts"],
  ["trash", "trash"],
  ["spam", "spam"],
  ["archive", "archive"],
  ["allMail", "all mail"],
]

export function placeOf(policy: FolderPolicy, path: string): FolderPlace {
  const system = SYSTEM.find(([key]) => policy[key] === path)
  if (system !== undefined) return { kind: system[1] }
  if (path.startsWith(policy.labelPrefix) && path.length > policy.labelPrefix.length) {
    return { kind: "label", name: path.slice(policy.labelPrefix.length) }
  }
  if (path.startsWith(policy.folderPrefix) && path.length > policy.folderPrefix.length) {
    return { kind: "folder", name: path.slice(policy.folderPrefix.length) }
  }
  return { kind: "other" }
}

const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]/u
const MAX_NAME = 200

function cleanName(name: string, what: string): string {
  if (CONTROL.test(name)) throw new Error(`the ${what} has a line break or control character`)
  const trimmed = name.trim()
  if (trimmed === "") throw new Error(`the ${what} is empty`)
  if (trimmed.length > MAX_NAME)
    throw new Error(`the ${what} is longer than ${MAX_NAME} characters`)
  return trimmed
}

export function labelPath(policy: FolderPolicy, name: string): string {
  const label = cleanName(name, "label name")
  if (label.includes("/")) throw new Error(`a label name cannot have "/": ${label}`)
  return `${policy.labelPrefix}${label}`
}

export function folderPath(policy: FolderPolicy, path: string): string {
  const folder = cleanName(path, "folder path")
  const parts = folder.split("/")
  if (parts.some((part) => part.trim() === "")) {
    throw new Error(`the folder path ${folder} has an empty part`)
  }
  return `${policy.folderPrefix}${parts.map((part) => part.trim()).join("/")}`
}

const MOVABLE: readonly FolderKind[] = ["inbox", "archive", "folder", "sent", "drafts", "spam"]

export function moveSource(policy: FolderPolicy, service: MailService, folder: string): void {
  const place = placeOf(policy, folder)
  if (MOVABLE.includes(place.kind)) return
  if (place.kind === "trash") {
    throw new Error(`a message leaves the trash only with ${service.id}_untrash, which asks first`)
  }
  throw new Error(
    `move takes a message from its folder, not from ${folder}: find it in its folder with ${service.id}_search`,
  )
}

export function moveTarget(policy: FolderPolicy, service: MailService, path: string): string {
  const place = placeOf(policy, path)
  if (place.kind === "inbox" || place.kind === "archive" || place.kind === "folder") return path
  if (place.kind === "trash") {
    throw new Error(`messages go to the trash only with ${service.id}_trash, which asks first`)
  }
  if (place.kind === "spam") throw new Error("messages cannot be moved to spam")
  if (place.kind === "label") {
    throw new Error(`${path} is a label: use ${service.id}_add_label`)
  }
  throw new Error(
    `messages can be moved only to ${policy.inbox}, ${policy.archive} or a folder under ${policy.folderPrefix}`,
  )
}
