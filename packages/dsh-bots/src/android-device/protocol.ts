import { agentChecks, type Check, type Checked } from "../vm-agent"
import { CLIPBOARD_LIMITS, DEVICE_STATES, INPUT_NOTES } from "./contract"

const NAME = 500
const MAX_SCREEN = 8192
const MAX_RENDERED = 400_000

export function resultChecks(agent: string) {
  const { boolean, either, integer, json, list, literal, nullable, object, oneOf, text } =
    agentChecks(agent)
  const size = object({ width: integer(1, MAX_SCREEN), height: integer(1, MAX_SCREEN) })
  const foreground = nullable(object({ package: text(NAME), activity: text(NAME) }))
  const rendered = either(text(MAX_RENDERED), json(160, MAX_RENDERED))

  return {
    status: object(
      { state: oneOf(DEVICE_STATES) },
      { android: text(64), screen: size, foreground },
    ),
    start: object({ state: oneOf(DEVICE_STATES), started: boolean }),
    tree: object({ snapshot: integer(1, 1e9), nodes: integer(0, 2_000), tree: rendered }),
    find: object({
      snapshot: integer(1, 1e9),
      matches: integer(0, 200),
      truncated: boolean,
      results: rendered,
    }),
    input: object(
      { foreground },
      {
        point: object({ x: integer(0, MAX_SCREEN), y: integer(0, MAX_SCREEN) }),
        notes: list(oneOf(INPUT_NOTES), INPUT_NOTES.length),
      },
    ),
    screenshot: object({
      format: literal("png"),
      width: integer(1, MAX_SCREEN),
      height: integer(1, MAX_SCREEN),
      bytes: integer(1, 16 << 20),
      data: text(22 << 20),
    }),
    launch: object({ component: text(NAME), foreground }),
    install: object({
      changed: list(
        object({ package: text(NAME), version_code: integer(0, Number.MAX_SAFE_INTEGER) }),
        100,
      ),
    }),
    clipboard_get: object({
      text: text(CLIPBOARD_LIMITS.read),
      length: integer(0, 1e9),
    }),
    clipboard_set: object({}),
  } satisfies Record<string, Check<unknown>>
}

type ResultChecks = ReturnType<typeof resultChecks>
export type AgentMethod = keyof ResultChecks
export type AgentResult<M extends AgentMethod> = Checked<ResultChecks[M]>

export const METHOD_TIMEOUT_MS: Record<AgentMethod, number> = {
  status: 60_000,
  start: 150_000,
  tree: 90_000,
  find: 90_000,
  input: 90_000,
  screenshot: 60_000,
  launch: 180_000,
  install: 420_000,
  clipboard_get: 60_000,
  clipboard_set: 60_000,
}
