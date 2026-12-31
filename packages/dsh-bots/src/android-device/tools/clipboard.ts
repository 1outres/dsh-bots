import { CLIPBOARD_LIMITS } from "../contract"
import { toolName } from "../wording"
import { between } from "./arguments"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"

const RESULT_CHARS = 64_000

export function clipboardTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  return [
    deviceTool(
      {
        name: "clipboard_get",
        kind: "observe",
        description: `Read ${wording.name}'s clipboard as text (limit characters, default ${CLIPBOARD_LIMITS.read}). What an app marked as sensitive, such as a password, is not read (clipboard_sensitive); a picture or a file is clipboard_not_text.`,
        parameters: {
          limit: { type: "integer", description: `1 to ${CLIPBOARD_LIMITS.read}.` },
        },
        maxResultChars: RESULT_CHARS,
        title: `Read the clipboard of ${wording.owned}?`,
        async run(args, run) {
          const { text, length } = await run.attachment.device.clipboardGet(
            between("limit", args.limit ?? CLIPBOARD_LIMITS.read, 1, CLIPBOARD_LIMITS.read),
            run.signal,
          )
          return { text, data: { length, truncated: length > text.length } }
        },
      },
      deps,
    ),
    deviceTool(
      {
        name: "clipboard_set",
        kind: "operate",
        description: `Put text on ${wording.name}'s clipboard, at most ${CLIPBOARD_LIMITS.set} characters; an empty text empties it. To type into a field use ${toolName(wording, "type")} instead. Every app can read the clipboard while it is in front, so put no password there.`,
        parameters: { text: { type: "string", required: true } },
        title: `Set the clipboard of ${wording.owned}?`,
        async run(args, run) {
          if (args.text.length > CLIPBOARD_LIMITS.set) {
            throw new Error(`text must have at most ${CLIPBOARD_LIMITS.set} characters`)
          }
          await run.attachment.device.clipboardSet(args.text, run.signal)
          return { data: { length: args.text.length } }
        },
      },
      deps,
    ),
  ]
}
