import {
  awaitHandoff,
  type HandoffDeps,
  type HandoffOutcome,
  handoffRequest,
  outcomeText as outcomeTextOf,
} from "../../../handoff"
import { DESKTOP_HANDOFF } from "../control"
import { type DesktopToolDefinition, type DesktopToolDeps, desktopTool } from "./define"

export { awaitHandoff, type HandoffDeps, type HandoffOutcome }

export const outcomeText = (outcome: HandoffOutcome): string =>
  outcomeTextOf(outcome, DESKTOP_HANDOFF)

export function handoffTools(
  deps: DesktopToolDeps & Omit<HandoffDeps, "control">,
): DesktopToolDefinition[] {
  return [
    desktopTool(
      {
        name: "request_handoff",
        description:
          "Ask the person to take over this desktop for a step only they should do (log in, type a password or a one-time code, solve a captcha, confirm something with their own judgement), then wait until they hand it back (wait_minutes, default 10, at most 30). The request and your reason show in their bot window, where they watch the screen and take over. Say exactly what to do in reason. Never ask them to type secrets into the conversation instead.",
        parameters: {
          reason: { type: "string", required: true },
          wait_minutes: { type: "integer" },
        },
        kind: "observe",
        concurrent: true,
        preview: (args) => ({
          title: "Ask the person to take over the bot's desktop?",
          fields: [{ label: "Reason", value: args.reason }],
        }),
        async run(args, run) {
          const { reason, waitMs } = handoffRequest(args)
          const outcome = await awaitHandoff(
            { control: deps.control, deadline: deps.deadline, now: deps.now },
            run.subject.id,
            reason,
            waitMs,
            run.signal,
          )
          return { text: outcomeText(outcome), data: { outcome: outcome.kind } }
        },
      },
      deps,
    ),
  ]
}
