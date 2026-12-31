import { awaitHandoff, handoffRequest, outcomeText } from "../../handoff"
import { toolName } from "../wording"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"

export function handoffTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording, control, deadline, now } = deps
  const words = { thing: wording.name, requestTool: toolName(wording, "request_handoff") }
  return [
    deviceTool(
      {
        name: "request_handoff",
        kind: "observe",
        concurrent: true,
        description: `Ask the person to take over ${wording.name} for a step only they should do (log in, type a password or a one-time code, solve a captcha, confirm something with their own judgement), then wait until they hand it back (wait_minutes, default 10, at most 30). The request and your reason show in their bot window, where they watch the screen and take over. Say exactly what to do in reason. Never ask them to type secrets into the conversation instead.`,
        parameters: {
          reason: { type: "string", required: true },
          wait_minutes: { type: "integer" },
        },
        title: `Ask the person to take over ${wording.owned}?`,
        check: (args) => void handoffRequest(args),
        async run(args, run) {
          const { reason, waitMs } = handoffRequest(args)
          const outcome = await awaitHandoff(
            { control, deadline, now },
            run.target.id,
            reason,
            waitMs,
            run.signal,
          )
          return { text: outcomeText(outcome, words), data: { outcome: outcome.kind } }
        },
      },
      deps,
    ),
  ]
}
