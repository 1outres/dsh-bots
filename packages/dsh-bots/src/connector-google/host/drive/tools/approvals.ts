import type { drive_v3 } from "@googleapis/drive"
import type {
  BotConnectorRun,
  BotConnectorToolDefinition,
  ConnectorJson,
  ConnectorPreviewField,
} from "@loutres/dsh-bot-core"
import { json, oneLine } from "../../../../mail/index"
import type { Google } from "../../google"
import { driveCalls } from "../access"
import { requiredText } from "../facts"
import { moveFile, updateFile } from "../files"
import { targetOf } from "../guard"
import type { DriveLimits } from "../limits"
import { changeFile, sourceOf } from "./changes"
import { FILE_PARAMETER, FOLDER_PARAMETER, tool } from "./kit"
import {
  contentField,
  type DriveSnapshot,
  fileFields,
  folderField,
  permissionOf,
  snapshotOf,
  snapshotOfAction,
} from "./snapshot"

const ROLES = ["reader", "commenter", "writer", "owner", "organizer"] as const
const SHARE_TYPES = ["user", "group", "domain", "anyone"] as const
const FORBIDDEN_ROLES =
  "Google Drive does not let a bot give away ownership; do that on the Google Drive page"

interface FileArguments {
  readonly file_id: string
  readonly path?: string
  readonly folder_id?: string
  readonly name?: string
}

interface SnapshotRequest {
  readonly withPermissions?: boolean
  readonly withSource?: boolean
  readonly withFolder?: boolean
}

function changeFields(args: FileArguments, snapshot: DriveSnapshot): ConnectorPreviewField[] {
  return [
    ...(args.name === undefined ? [] : [{ label: "New name", value: oneLine(args.name) }]),
    ...(args.path === undefined ? [] : [contentField(snapshot.content, args.path)]),
  ]
}

export function approvalTools(google: Google, limits: DriveLimits): BotConnectorToolDefinition[] {
  const as = driveCalls(google)

  const snapshotFile =
    (request: SnapshotRequest) =>
    async (args: FileArguments, run: BotConnectorRun): Promise<ConnectorJson> => {
      const target = await as(run, (access) =>
        targetOf(access, args.file_id, run.signal, request.withPermissions === true),
      )
      const snapshot = snapshotOf(target)
      const content =
        request.withSource === true && args.path !== undefined
          ? await sourceOf(run, args.path, limits)
          : undefined
      const folderId = args.folder_id
      const folder =
        request.withFolder === true && folderId !== undefined
          ? await as(run, (access) => targetOf(access, folderId, run.signal))
          : undefined
      return json({
        ...snapshot,
        ...(content === undefined ? {} : { content }),
        ...(folder === undefined
          ? {}
          : { folder: { id: folder.facts.id, name: folder.facts.name, path: folder.path } }),
      })
    }

  const unchanged = async (args: FileArguments, run: BotConnectorRun) => {
    const expected = snapshotOfAction(
      run.trigger.kind === "approval" ? run.trigger.snapshot : undefined,
    )
    const now = await as(run, (access) => targetOf(access, args.file_id, run.signal))
    return now.facts.version === expected.file.version
      ? { proceed: true as const }
      : { proceed: false as const, reason: "the file changed since it was shown" }
  }

  const changedResult = (updated: drive_v3.Schema$File) => {
    const id = requiredText(updated.id, "id")
    const name = requiredText(updated.name, "name")
    return {
      text: `Changed the file ${id} "${oneLine(name)}".`,
      data: { id, name },
    }
  }

  return [
    tool({
      name: "update_file",
      description:
        "Change a file other people can see: replace its content with a file of this environment, change its name, or both. Asks the user first. Google documents, spreadsheets and slides keep their content: only their name can change here.",
      parameters: {
        file_id: FILE_PARAMETER,
        path: {
          type: "string",
          description: "A file of this environment whose content replaces the file's content.",
        },
        name: { type: "string", description: "A new name." },
      },
      permission: "ask",
      snapshot: snapshotFile({ withSource: true }),
      preview: (args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        return {
          title: "Change this file?",
          fields: [...fileFields(state.file), ...changeFields(args, state)],
        }
      },
      recheck: unchanged,
      async execute(args, run) {
        const target = await as(run, (access) => targetOf(access, args.file_id, run.signal))
        const updated = await as(run, (access) => changeFile(access, run, target, args, limits))
        return changedResult(updated)
      },
    }),
    tool({
      name: "move_file",
      description:
        "Move a file to another folder of My Drive, a folder other people can see or a shared drive. Asks the user first.",
      parameters: {
        file_id: FILE_PARAMETER,
        folder_id: {
          ...FOLDER_PARAMETER,
          required: true,
          description: "The folder to move it to.",
        },
      },
      permission: "ask",
      snapshot: snapshotFile({ withFolder: true }),
      preview: (args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        return {
          title: "Move this file?",
          fields: [...fileFields(state.file), folderField(state.folder, args.folder_id)],
        }
      },
      recheck: unchanged,
      async execute(args, run) {
        const target = await as(run, (access) => targetOf(access, args.file_id, run.signal))
        const folder = await as(run, (access) => targetOf(access, args.folder_id, run.signal))
        if (folder.facts.kind !== "folder") {
          throw new Error(`"${oneLine(folder.facts.name)}" is not a folder`)
        }
        const moved = await as(run, (access) => moveFile(access, target, folder, run.signal))
        return {
          text: `Moved "${oneLine(requiredText(moved.name, "name"))}" (${requiredText(moved.id, "id")}) into ${folder.path}.`,
          data: { id: folder.facts.id, path: folder.path },
        }
      },
    }),
    tool({
      name: "trash_file",
      description:
        "Move a file to the trash of Google Drive. The owner can still restore it. Asks the user first.",
      parameters: { file_id: FILE_PARAMETER },
      permission: "ask",
      snapshot: snapshotFile({}),
      preview: (_args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        return { title: "Move this file to the trash?", fields: fileFields(state.file) }
      },
      recheck: unchanged,
      async execute(args, run) {
        const updated = await as(run, (access) =>
          updateFile(access, args.file_id, { trashed: true }, {}, run.signal),
        )
        return changedResult(updated)
      },
    }),
    tool({
      name: "untrash_file",
      description: "Take a file out of the trash of Google Drive. Asks the user first.",
      parameters: { file_id: FILE_PARAMETER },
      permission: "ask",
      snapshot: snapshotFile({}),
      preview: (_args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        return { title: "Take this file out of the trash?", fields: fileFields(state.file) }
      },
      recheck: unchanged,
      async execute(args, run) {
        const updated = await as(run, (access) =>
          updateFile(access, args.file_id, { trashed: false }, {}, run.signal),
        )
        return changedResult(updated)
      },
    }),
    tool({
      name: "share_file",
      description:
        "Let other people see or change a file: add one person or group, a whole domain, or anyone with the link. Asks the user first. Google emails the new people if notify is true. Ownership cannot be given away here.",
      parameters: {
        file_id: FILE_PARAMETER,
        type: {
          type: "string",
          enum: [...SHARE_TYPES],
          required: true,
          description:
            "user or group (one person or group), domain (everyone of a domain), anyone (whoever has the link).",
        },
        email_address: { type: "string", description: "The person's or group's email address." },
        domain: { type: "string", description: "The domain, for type domain." },
        role: {
          type: "string",
          enum: [...ROLES],
          required: true,
          description: "reader (can see), commenter (can comment) or writer (can change).",
        },
        notify: {
          type: "boolean",
          required: true,
          description: "Whether Google emails the people about it.",
        },
        message: { type: "string", description: "A note to the people in that email." },
      },
      permission: "ask",
      snapshot: snapshotFile({ withPermissions: true }),
      preview: (args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        const who =
          args.type === "anyone"
            ? "anyone with the link"
            : (args.email_address ?? args.domain ?? `a ${args.type}`)
        return {
          title:
            args.type === "anyone"
              ? "Make this file open to anyone with the link?"
              : "Share this file?",
          fields: [
            ...fileFields(state.file),
            { label: "Share with", value: who },
            { label: "Role", value: args.role },
            { label: "Google emails them", value: args.notify ? "yes" : "no" },
          ],
          ...(args.message === undefined ? {} : { body: args.message }),
        }
      },
      recheck: unchanged,
      async execute(args, run) {
        if (args.role === "owner" || args.role === "organizer") throw new Error(FORBIDDEN_ROLES)
        const address =
          args.type === "user" || args.type === "group"
            ? requiredAddress(args.email_address, "email_address", args.type)
            : undefined
        const domain =
          args.type === "domain" ? requiredAddress(args.domain, "domain", "domain") : undefined
        if (
          args.type === "anyone" &&
          (args.email_address !== undefined || args.domain !== undefined)
        ) {
          throw new Error(
            "type anyone shares with everyone who has the link; leave out email_address and domain",
          )
        }
        const created = await as(run, (access) =>
          access.drive.permissions
            .create(
              {
                fileId: args.file_id,
                supportsAllDrives: true,
                sendNotificationEmail: args.notify,
                fields: "id,type,role,emailAddress,domain,displayName",
                ...(args.message === undefined ? {} : { emailMessage: args.message }),
                requestBody: {
                  type: args.type,
                  role: args.role,
                  ...(address === undefined ? {} : { emailAddress: address }),
                  ...(domain === undefined ? {} : { domain }),
                },
              },
              { signal: run.signal },
            )
            .then((response) => response.data),
        )
        return {
          text: `Shared the file with ${oneLine(
            created.emailAddress ?? created.domain ?? args.type,
          )} as ${requiredText(created.role, "role")}.`,
          data: { permission: json(created) },
        }
      },
    }),
    tool({
      name: "update_permission",
      description:
        "Change the role of one permission of a file, such as from reader to writer. Asks the user first. The owner's role cannot be changed here.",
      parameters: {
        file_id: FILE_PARAMETER,
        permission_id: {
          type: "string",
          required: true,
          description: "The permission's id, as gdrive_list_permissions shows it.",
        },
        role: { type: "string", enum: [...ROLES], required: true, description: "The new role." },
      },
      permission: "ask",
      snapshot: snapshotFile({ withPermissions: true }),
      preview: (args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        const current = permissionOf(state, args.permission_id)
        return {
          title: "Change who can see this file?",
          fields: [
            ...fileFields(state.file),
            { label: "Person", value: current?.who ?? args.permission_id },
            { label: "Role now", value: current?.role ?? "(not on this file)" },
            { label: "New role", value: args.role },
          ],
        }
      },
      recheck: unchanged,
      async execute(args, run) {
        if (args.role === "owner" || args.role === "organizer") throw new Error(FORBIDDEN_ROLES)
        const current = await permissionOfFile(as, run, args.file_id, args.permission_id)
        if (current.role === "owner") {
          throw new Error("this is the owner's permission, so its role cannot be changed here")
        }
        await as(run, (access) =>
          access.drive.permissions.update(
            {
              fileId: args.file_id,
              permissionId: args.permission_id,
              supportsAllDrives: true,
              fields: "id,type,role,emailAddress,domain,displayName",
              requestBody: { role: args.role },
            },
            { signal: run.signal },
          ),
        )
        return {
          text: `Changed the role of ${oneLine(current.who)} to ${args.role}.`,
          data: { id: args.permission_id, role: args.role },
        }
      },
    }),
    tool({
      name: "remove_permission",
      description:
        "Take one permission away from a file, so those people can no longer open it with it. Asks the user first. The owner's own permission cannot be removed here.",
      parameters: {
        file_id: FILE_PARAMETER,
        permission_id: {
          type: "string",
          required: true,
          description: "The permission's id, as gdrive_list_permissions shows it.",
        },
      },
      permission: "ask",
      snapshot: snapshotFile({ withPermissions: true }),
      preview: (args, snapshot) => {
        const state = snapshotOfAction(snapshot)
        const current = permissionOf(state, args.permission_id)
        return {
          title: "Take this permission away?",
          fields: [
            ...fileFields(state.file),
            { label: "Person", value: current?.who ?? args.permission_id },
            { label: "Role now", value: current?.role ?? "(not on this file)" },
          ],
        }
      },
      recheck: unchanged,
      async execute(args, run) {
        const current = await permissionOfFile(as, run, args.file_id, args.permission_id)
        if (current.role === "owner") {
          throw new Error("this is the owner's own permission, so it cannot be removed here")
        }
        await as(run, (access) =>
          access.drive.permissions.delete(
            {
              fileId: args.file_id,
              permissionId: args.permission_id,
              supportsAllDrives: true,
            },
            { signal: run.signal },
          ),
        )
        return {
          text: `Took the permission of ${oneLine(current.who)} away.`,
          data: { id: args.permission_id },
        }
      },
    }),
  ]
}

function requiredAddress(value: string | undefined, field: string, type: string): string {
  if (value === undefined || value === "") throw new Error(`type ${type} needs ${field}`)
  return value
}

async function permissionOfFile(
  as: ReturnType<typeof driveCalls>,
  run: BotConnectorRun,
  fileId: string,
  permissionId: string,
): Promise<{ readonly who: string; readonly role: string }> {
  const target = await as(run, (access) => targetOf(access, fileId, run.signal, true))
  const permission = (target.facts.permissions ?? []).find((entry) => entry.id === permissionId)
  if (permission === undefined) {
    throw new Error(
      `the file has no permission ${permissionId}; list them with gdrive_list_permissions`,
    )
  }
  return {
    who: permission.emailAddress ?? permission.domain ?? permission.type,
    role: permission.role,
  }
}
