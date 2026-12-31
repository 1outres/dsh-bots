import { agentChecks, type RpcClient } from "../../vm-agent"
import {
  ELEMENT_STATES,
  OUTLINE_LIMITS as LIMITS,
  type OutlineReading,
  type OutlineSource,
} from "./contract"

export const OUTLINE_TIMEOUT_MS = 45_000

const MAX_EDGE = 100_000
const MAX_PROBLEM = 4_100

function readingCheck(agent: string) {
  const { integer, list, literal, nullable, object, oneOf, text } = agentChecks(agent)
  const state = object({ state: oneOf(["stopped", "booting", "waiting", "read"] as const) })
  const waiting = object({ state: literal("waiting"), problem: nullable(text(MAX_PROBLEM)) })
  const read = object({
    state: literal("read"),
    elements: list(
      object({
        role: text(LIMITS.role),
        label: text(LIMITS.label),
        states: list(oneOf(ELEMENT_STATES), ELEMENT_STATES.length),
        rect: list(integer(-MAX_EDGE, MAX_EDGE), 4),
      }),
      LIMITS.elements,
    ),
    omitted: integer(0, 100_000),
  })
  return (value: unknown): OutlineReading => {
    const now = state(value, "outline").state
    if (now === "waiting") return waiting(value, "outline")
    if (now !== "read") return { state: "waiting", problem: null }
    const { elements, omitted } = read(value, "outline")
    return {
      state: "read",
      omitted,
      elements: elements.map(({ rect, ...element }) => {
        const [x, y, width, height] = rect
        if (x === undefined || y === undefined || width === undefined || height === undefined) {
          throw new Error("an element of the outline has no place on the screen")
        }
        return { ...element, rect: { x, y, width, height } }
      }),
    }
  }
}

export function createOutlineSource(rpc: Pick<RpcClient, "call">, agent: string): OutlineSource {
  const check = readingCheck(agent)
  return {
    outline: async (signal) =>
      check(await rpc.call("outline", {}, { timeoutMs: OUTLINE_TIMEOUT_MS, signal })),
  }
}
