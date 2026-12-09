import type {
  BotConnectorBotRun,
  BotConnectorTool,
  BotConnectorToolDefinition,
  ConnectorPreview,
} from "@1outres/dsh-bot-core"
import type { BrowserConnections } from "../connections"
import { markTab } from "../helper/marks"
import { HelperProtocolError } from "../helper/protocol"
import { type HelperRun, startHelper } from "../helper/run"
import type { BrowserAttachment } from "../session"
import { EXCLUSIVE_PAGE, evaluateInPage, MAX_RESULT_CHARS, withReconnection } from "../tools"
import { CDP_HOST_PORT, KEYS_HELPER } from "../vm/layout"
import { type KeyStroke, parseKeyStrokes } from "./chords"
import { eventsOfStroke } from "./events"
import { KeysFailureError } from "./failures"
import type { Layout } from "./layout"
import { LAYOUT_IDS } from "./layout"
import { layoutOf } from "./layouts"
import { KEYS_ATTRIBUTE } from "./marks"
import { type KeysReply, type KeysRequest, parseKeysReply } from "./protocol"
import { strokesOfText } from "./text"

export const MAX_KEYS = 64
export const MAX_TEXT = 1_000

const KEYS_TIMEOUT_MS = 60_000

export interface KeysToolDeps {
  readonly connections: BrowserConnections
  mark(): string
  deadline(ms: number): AbortSignal
}

type Run = BotConnectorBotRun<BrowserAttachment>
type Parameters = NonNullable<BotConnectorTool["parameters"]>

const tool = <const S extends Parameters>(
  definition: BotConnectorTool<S, Run>,
): BotConnectorToolDefinition<Run> => definition as BotConnectorToolDefinition<Run>

const preview = (title: string, fields: ConnectorPreview["fields"]): ConnectorPreview => ({
  title,
  fields,
})

const short = (value: string) => (value.length > 300 ? `${value.slice(0, 300)}…` : value)

const keysDescription =
  'Send keys to the system behind a canvas, like a VNC or VM console, as real key presses. Use it for a screen that this browser only draws as an image; for a field on a normal page use browser_type or browser_fill_form. layout is the keyboard layout of that system, not of this browser. The keys go to the focused element of the current tab, so click the screen first. Each key is (modifier+)*code: Shift, Control, Alt or Meta (each at most once) and then a W3C UI Events code of that layout, like "Shift+IntlRo", "Control+KeyC" or "Lang1". Nothing is sent when one key is not in that layout.'

const textDescription =
  "Send text to the system behind a canvas, like a VNC or VM console, one key press for each character, as real key presses. Use it for a screen that this browser only draws as an image; for a field on a normal page use browser_type or browser_fill_form. layout is the keyboard layout of that system, not of this browser. The keys go to the focused element of the current tab, so click the screen first. \\n is Enter, \\t is Tab and a space is Space. If one character has no key in that layout, nothing is sent and the error names the characters."

async function expect<K extends KeysReply["kind"]>(
  helper: HelperRun,
  kind: K,
): Promise<Extract<KeysReply, { kind: K }>> {
  const reply = parseKeysReply(await helper.next())
  if (reply.kind === "error") throw new KeysFailureError(reply.code)
  if (reply.kind !== kind) throw new HelperProtocolError("out of order")
  return reply as Extract<KeysReply, { kind: K }>
}

async function press(
  deps: KeysToolDeps,
  run: Run,
  layout: Layout,
  strokes: readonly KeyStroke[],
): Promise<string> {
  const mark = deps.mark()
  await evaluateInPage(run, { function: markTab(KEYS_ATTRIBUTE, mark) })
  const signal = AbortSignal.any([run.signal, deps.deadline(KEYS_TIMEOUT_MS)])
  const helper = await startHelper(run.environment, KEYS_HELPER, signal)
  try {
    const request: KeysRequest = { devtools: CDP_HOST_PORT, mark }
    await helper.send(request)
    const located = await expect(helper, "located")
    for (const stroke of strokes) {
      await helper.send({ press: { events: eventsOfStroke(layout, stroke) } })
    }
    await helper.send({ finish: true })
    const done = await expect(helper, "done")
    if (done.count !== strokes.length) {
      throw new HelperProtocolError(`a count of ${done.count} keys instead of ${strokes.length}`)
    }
    const keys = strokes.length === 1 ? "key" : "keys"
    return `Pressed ${strokes.length} ${keys} with the ${layout.id} keyboard layout in ${located.origin}. Take a browser_take_screenshot to see the screen.`
  } finally {
    helper.terminate()
  }
}

function unknownCharacters(layout: Layout, characters: readonly string[]): string {
  const shown = characters
    .slice(0, 10)
    .map((character) => JSON.stringify(character))
    .join(", ")
  const more = characters.length - 10
  return `the ${layout.id} layout cannot type these characters: ${shown}${more > 0 ? ` and ${more} more` : ""}. Nothing was sent.`
}

export function keysTools(deps: KeysToolDeps): readonly BotConnectorToolDefinition<Run>[] {
  return [
    tool({
      name: "press_keys",
      description: keysDescription,
      parameters: {
        layout: {
          type: "string",
          enum: LAYOUT_IDS,
          required: true,
          description: "The keyboard layout of the system that gets the keys.",
        },
        keys: {
          type: "array",
          items: { type: "string" },
          required: true,
          description:
            "1 to 64 keys. Each is (modifier+)*code, with the modifiers Shift, Control, Alt and Meta (each at most once) and a W3C UI Events code of the layout.",
        },
      },
      permission: "allow",
      exclusive: EXCLUSIVE_PAGE,
      maxResultChars: MAX_RESULT_CHARS,
      preview: (args) =>
        preview("Press keys in the bot's browser?", [
          { label: "layout", value: args.layout },
          { label: "keys", value: args.keys.join(", ") },
        ]),
      async execute(args, run) {
        if (args.keys.length === 0 || args.keys.length > MAX_KEYS) {
          throw new Error(`keys must list 1 to ${MAX_KEYS} keys`)
        }
        const layout = layoutOf(args.layout)
        const text = await press(deps, run, layout, parseKeyStrokes(layout, args.keys))
        return withReconnection({ text }, deps.connections, run.subject.id)
      },
    }),
    tool({
      name: "type_keys",
      description: textDescription,
      parameters: {
        layout: {
          type: "string",
          enum: LAYOUT_IDS,
          required: true,
          description: "The keyboard layout of the system that gets the keys.",
        },
        text: {
          type: "string",
          required: true,
          description: `The text to type, up to ${MAX_TEXT} characters. \\n is Enter and \\t is Tab.`,
        },
      },
      permission: "allow",
      exclusive: EXCLUSIVE_PAGE,
      maxResultChars: MAX_RESULT_CHARS,
      preview: (args) =>
        preview("Type text in the bot's browser?", [
          { label: "layout", value: args.layout },
          { label: "text", value: short(args.text) },
        ]),
      async execute(args, run) {
        const characters = Array.from(args.text)
        if (characters.length === 0 || characters.length > MAX_TEXT) {
          throw new Error(`text must have 1 to ${MAX_TEXT} characters`)
        }
        const layout = layoutOf(args.layout)
        const typed = strokesOfText(layout, args.text)
        if (typed.kind === "unknown") {
          throw new Error(unknownCharacters(layout, typed.characters))
        }
        const text = await press(deps, run, layout, typed.strokes)
        return withReconnection({ text }, deps.connections, run.subject.id)
      },
    }),
  ]
}
