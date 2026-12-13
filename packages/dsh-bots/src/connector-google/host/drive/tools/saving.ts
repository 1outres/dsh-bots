import type { BotConnectorToolDefinition } from "@loutres/dsh-bot-core"
import { json, oneLine, sizeLabel, workspacePath, writeFileOf } from "../../../../mail/index"
import type { Google } from "../../google"
import { driveCalls } from "../access"
import {
  exportMediaType,
  exportOptionsOf,
  extensionListOf,
  googleNameOf,
  isGoogleFormat,
} from "../formats"
import { targetOf } from "../guard"
import type { DriveLimits } from "../limits"
import { FILE_PARAMETER, requireWithinSize, tool } from "./kit"

export function savingTools(google: Google, limits: DriveLimits): BotConnectorToolDefinition[] {
  const as = driveCalls(google)
  return [
    tool({
      name: "save_file",
      description: `Save a file of Google Drive into this environment and get its path. A Google document, spreadsheet or slides is first exported in the format you give (pdf, docx, xlsx, csv, pptx…). Other files are saved as they are, so give no format for them. Files up to ${limits.maxDownloadBytes} bytes.`,
      parameters: {
        file_id: FILE_PARAMETER,
        path: {
          type: "string",
          required: true,
          description: "Where to save it; relative paths start at your workspace.",
        },
        format: {
          type: "string",
          description:
            "For a Google format only: a document as pdf, docx, md, txt, odt or html, a spreadsheet as xlsx, pdf, csv or ods, slides as pptx, pdf, txt or odp. The first sheet alone is exported as csv.",
        },
      },
      permission: "allow",
      files: "write",
      preview: (args) => ({
        title: "Save this Google Drive file?",
        fields: [
          { label: "File", value: args.file_id },
          { label: "Path", value: args.path },
          ...(args.format === undefined ? [] : [{ label: "Format", value: args.format }]),
        ],
      }),
      async execute(args, run) {
        const target = await as(run, (access) => targetOf(access, args.file_id, run.signal))
        const name = oneLine(target.facts.name)
        if (target.facts.kind === "folder") {
          throw new Error(`${name} is a folder; save the files inside it one by one`)
        }
        const plan = savePlanOf(target.facts.mimeType, name, args.format)
        requireWithinSize(target.facts.size, limits.maxDownloadBytes, name, "was not saved")
        const data = await as(run, (access) =>
          plan.kind === "export"
            ? access.transfer.exportFile(target.facts.id, plan.mediaType, {
                maxBytes: limits.maxDownloadBytes,
                signal: run.signal,
              })
            : access.transfer.media(target.facts.id, {
                maxBytes: limits.maxDownloadBytes,
                signal: run.signal,
              }),
        )
        const path = workspacePath(run.files, args.path)
        if (path.endsWith("/")) throw new Error(`${args.path} is not a file path`)
        await writeFileOf(run.files, path, data)
        return {
          text: `Saved ${name} (${sizeLabel(data.byteLength)}, ${plan.mediaType}) to ${path}.`,
          data: json({ path, bytes: data.byteLength, mediaType: plan.mediaType }),
        }
      },
    }),
  ]
}

interface SavePlan {
  readonly kind: "export" | "media"
  readonly mediaType: string
}

function savePlanOf(mimeType: string, name: string, format: string | undefined): SavePlan {
  const options = exportOptionsOf(mimeType)
  if (options === undefined) {
    if (format !== undefined) {
      throw new Error(`${name} is not a Google format; give no format to save it as it is`)
    }
    if (isGoogleFormat(mimeType)) {
      throw new Error(`Google Drive cannot export ${googleNameOf(mimeType)}`)
    }
    return { kind: "media", mediaType: mimeType }
  }
  if (format === undefined) {
    throw new Error(
      `${name} is a ${googleNameOf(mimeType)}; give the format to save it as: ${extensionListOf(options)}`,
    )
  }
  return { kind: "export", mediaType: exportMediaType(mimeType, format) }
}
