import type {
  BotConnectorResult,
  BotConnectorRun,
  BotConnectorToolDefinition,
} from "@1outres/dsh-bot-core"
import { json } from "../kit/text"
import { toolsFor } from "../kit/tools"
import { type DraftSnapshot, draftRecheck, draftSnapshotOf } from "../model/draft"
import { previewOf } from "../model/preview"
import { OUTGOING_ASK_TTL_MS } from "./outgoing-tools"

export interface DraftSendingBackend<A, H> {
  readonly removal: string
  find(run: BotConnectorRun<A, H>, draftId: string): Promise<DraftSnapshot | undefined>
  send(
    run: BotConnectorRun<A, H>,
    draftId: string,
    shown: DraftSnapshot | undefined,
  ): Promise<BotConnectorResult>
}

export const SEND_DRAFT_DESCRIPTION =
  "Send a saved draft exactly as it is now (plain text, its attachments, Bcc and reply headers). Refused if the draft changes before approval or has HTML."

export function draftSendingTool<A, H>(
  backend: DraftSendingBackend<A, H>,
): BotConnectorToolDefinition<A, H> {
  const { tool } = toolsFor<A, H>()
  const shownOf = (run: BotConnectorRun<A, H>) =>
    draftSnapshotOf(run.trigger.kind === "approval" ? run.trigger.snapshot : undefined)
  return tool({
    name: "send_draft",
    description: SEND_DRAFT_DESCRIPTION,
    parameters: { draft_id: { type: "string", required: true } },
    permission: "ask",
    ask: { ttlMs: OUTGOING_ASK_TTL_MS },
    exclusive: "send-draft",
    maxResultChars: 256_000,
    async snapshot(args, run) {
      const found = await backend.find(run, args.draft_id)
      if (found === undefined) throw new Error(`there is no draft ${args.draft_id}`)
      return json(found)
    },
    preview: (args, snapshot) =>
      previewOf("Send this draft?", draftSnapshotOf(snapshot).message, [
        { label: "Draft", value: args.draft_id },
        { label: "After sending", value: backend.removal },
      ]),
    recheck: async (args, run) =>
      draftRecheck(args.draft_id, shownOf(run), await backend.find(run, args.draft_id)),
    execute: (args, run) =>
      backend.send(run, args.draft_id, run.trigger.kind === "approval" ? shownOf(run) : undefined),
  })
}
