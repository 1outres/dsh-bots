import { screenshotTool, toolName } from "../wording"
import { between } from "./arguments"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"

const DEFAULTS = { maxNodes: 150, maxDepth: 24, maxText: 80, limit: 20 } as const
const RESULT_CHARS = 64_000

const FORMAT = {
  type: "string",
  enum: ["text", "json"],
  description: "text (default): one line per element; json for code that filters.",
} as const
const MAX_TEXT = {
  type: "integer",
  description: "Characters of text per element, 8 to 4000.",
} as const
const GEOMETRY = { type: "boolean", description: "Add each element's screen rectangle." } as const

const maxText = (value: number | undefined) =>
  between("max_text", value ?? DEFAULTS.maxText, 8, 4_000)

export function elementTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  const [tree, find, image] = [
    toolName(wording, "tree"),
    toolName(wording, "find"),
    screenshotTool(wording),
  ]
  return [
    deviceTool(
      {
        name: "tree",
        kind: "observe",
        description:
          `Read what is on the ${wording.screen} screen as a tree of elements — start here, before any screenshot. Each line is ` +
          `[id] role "name" text="…" id=resource-id states; ids are for ${toolName(wording, "tap")} and ${toolName(wording, "swipe")}. ` +
          `Containers without content are folded, passwords are left out. Ids stay valid for the 8 latest ${tree}/${find} calls, as long as the element does not move or change (else stale_element). ` +
          `Defaults: max_nodes ${DEFAULTS.maxNodes}, max_depth ${DEFAULTS.maxDepth}, max_text ${DEFAULTS.maxText}. ` +
          `Right after a change part of the screen can be missing, and a web page can be missing whole after its browser came back to the front: tap the page once and read again, or use ${image}.`,
        parameters: {
          format: FORMAT,
          max_nodes: { type: "integer", description: "1 to 2000." },
          max_depth: { type: "integer", description: "1 to 64." },
          max_text: MAX_TEXT,
          geometry: GEOMETRY,
        },
        maxResultChars: RESULT_CHARS,
        title: `Read the screen of ${wording.owned}?`,
        async run(args, run) {
          const read = await run.attachment.device.tree(
            {
              format: args.format ?? "text",
              max_nodes: between("max_nodes", args.max_nodes ?? DEFAULTS.maxNodes, 1, 2_000),
              max_depth: between("max_depth", args.max_depth ?? DEFAULTS.maxDepth, 1, 64),
              max_text: maxText(args.max_text),
              geometry: args.geometry ?? false,
            },
            run.signal,
          )
          const head = `snapshot ${read.snapshot}: ${read.nodes} elements`
          return typeof read.tree === "string"
            ? { text: `${head}\n${read.tree}` }
            : { text: head, data: read.tree }
        },
      },
      deps,
    ),
    deviceTool(
      {
        name: "find",
        kind: "observe",
        description: `Search the ${wording.screen} screen for elements by role (exact, like "Button", "EditText"), name, text and resource_id (parts; name and text in any case) and states (all of them: clickable, checked, disabled, focused, scrollable, selected…). Answers up to limit (default ${DEFAULTS.limit}) matches with ids. Only what is on the screen is found: scroll for the rest.`,
        parameters: {
          role: { type: "string" },
          name: { type: "string" },
          text: { type: "string", description: "Part of the text or the name." },
          resource_id: { type: "string" },
          states: { type: "array", items: { type: "string" } },
          limit: { type: "integer", description: "1 to 200." },
          format: FORMAT,
          max_text: MAX_TEXT,
          geometry: GEOMETRY,
        },
        maxResultChars: RESULT_CHARS,
        title: `Search the screen of ${wording.owned}?`,
        async run(args, run) {
          const { role, name, text, resource_id, states } = args
          if (
            [role, name, text, resource_id].every((value) => value === undefined) &&
            (states ?? []).length === 0
          ) {
            throw new Error("give role, name, text, resource_id or states")
          }
          const found = await run.attachment.device.find(
            {
              ...(role === undefined ? {} : { role }),
              ...(name === undefined ? {} : { name }),
              ...(text === undefined ? {} : { text }),
              ...(resource_id === undefined ? {} : { resource_id }),
              ...(states === undefined ? {} : { states }),
              limit: between("limit", args.limit ?? DEFAULTS.limit, 1, 200),
              format: args.format ?? "text",
              max_text: maxText(args.max_text),
              geometry: args.geometry ?? false,
            },
            run.signal,
          )
          const head = `snapshot ${found.snapshot}: ${found.matches} matches${found.truncated ? " (more exist: narrow the search or raise limit)" : ""}`
          return typeof found.results === "string"
            ? { text: found.results === "" ? head : `${head}\n${found.results}` }
            : { text: head, data: found.results }
        },
      },
      deps,
    ),
  ]
}
