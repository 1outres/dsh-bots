import { AgentCallError, agentChecks, checkScreenshot, type RpcClient } from "../../vm-agent"
import type { StillCapture, StillSource } from "./contract"

export const STILL_TIMEOUT_MS = 20_000

const LIMITS = { maxBytes: 512 << 10, maxSide: 2_400 } as const
const MAX_SCREEN = 8_192

function captureCheck(agent: string) {
  const { integer, literal, object, oneOf, text } = agentChecks(agent)
  const state = object({ state: oneOf(["stopped", "booting", "running"] as const) })
  const picture = object({
    format: literal("jpeg"),
    width: integer(1, LIMITS.maxSide),
    height: integer(1, LIMITS.maxSide),
    bytes: integer(1, LIMITS.maxBytes),
    data: text(700 << 10),
    screen: object({ width: integer(1, MAX_SCREEN), height: integer(1, MAX_SCREEN) }),
  })
  return (value: unknown): StillCapture => {
    const seen = state(value, "still").state
    if (seen !== "running") return { state: seen }
    const { screen, ...shot } = picture(value, "still")
    const { width, height } = checkScreenshot(shot, LIMITS)
    return { state: seen, mediaType: "image/jpeg", data: shot.data, width, height, screen }
  }
}

export function createStillSource(rpc: Pick<RpcClient, "call">, agent: string): StillSource {
  const check = captureCheck(agent)
  return {
    async still(signal) {
      try {
        return check(await rpc.call("still", {}, { timeoutMs: STILL_TIMEOUT_MS, signal }))
      } catch (error) {
        if (!(error instanceof AgentCallError) || error.code !== "pillow_missing") throw error
        return { state: "blocked", reason: "pillow", detail: error.message }
      }
    },
  }
}
