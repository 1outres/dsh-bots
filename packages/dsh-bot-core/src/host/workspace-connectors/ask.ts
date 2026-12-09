import type { Agent } from "@deepseek-ai/dsh-agent"
import { connectionName } from "../../shared/connections"
import type { ConnectorJson, ConnectorPreview, WorkspaceSubject } from "../../shared/connectors"
import type { ConnectionRecord } from "../connections/domain"
import type { CatalogTool } from "../connectors/catalog"
import { takeSnapshot } from "../connectors/execution"
import { previewProblem } from "../connectors/preview"
import type { ConnectorRuns } from "../connectors/runs"
import type { ConnectorToolReply } from "../connectors/texts"
import type { DshApprovalOutcome } from "../interactions/dsh"
import type { WorkspaceApprovals } from "./approval"
import {
  approvalAsked,
  approvalAskFailed,
  approvalDisplayReason,
  approvalDisplayReasonWithoutAccount,
  approvalMissing,
  approvalReason,
  approvalReasonWithoutAccount,
  approvalRefusedReply,
} from "./texts"

export interface WorkspaceAskRequest {
  readonly subject: WorkspaceSubject
  readonly entry: CatalogTool
  readonly connection?: ConnectionRecord
  readonly agent: Agent
  readonly callId: string
  readonly signal: AbortSignal
  readonly args: ConnectorJson
}

export type WorkspaceAskOutcome =
  | {
      readonly kind: "approved"
      readonly actionId: string
      readonly approvedAt: number
      readonly snapshot: ConnectorJson | undefined
    }
  | { readonly kind: "refused"; readonly reply: ConnectorToolReply }

export interface WorkspaceAskDeps {
  readonly approvals: WorkspaceApprovals | undefined
  runs: Pick<ConnectorRuns, "prepare">
  newId(): string
  now(): number
  log(message: string): void
}

export interface WorkspaceAsk {
  ask(request: WorkspaceAskRequest): Promise<WorkspaceAskOutcome>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createWorkspaceAsk(deps: WorkspaceAskDeps): WorkspaceAsk {
  const readSnapshot = async (request: WorkspaceAskRequest): Promise<ConnectorJson | undefined> => {
    const { entry, args, signal } = request
    if (entry.tool.snapshot === undefined) return undefined
    const prepared = await deps.runs.prepare(request.subject, entry, { kind: "call" }, signal, {
      kind: "snapshot",
      callerSessionId: request.agent.id,
      ...(request.connection === undefined ? {} : { connection: request.connection }),
    })
    try {
      return await takeSnapshot(entry, args, prepared.run)
    } catch (error) {
      throw new Error(`${entry.name} could not read what this call concerns: ${messageOf(error)}`)
    } finally {
      prepared.release()
    }
  }

  const describe = (
    entry: CatalogTool,
    args: ConnectorJson,
    snapshot: ConnectorJson | undefined,
  ): ConnectorPreview => {
    let preview: ConnectorPreview
    try {
      preview = entry.tool.preview(entry.split(args).own as never, snapshot)
    } catch (error) {
      throw new Error(`${entry.name} could not describe this call: ${messageOf(error)}`)
    }
    const problem = previewProblem(preview)
    if (problem !== undefined) throw new Error(`${entry.name}: ${problem}`)
    return preview
  }

  return {
    async ask(request) {
      const { approvals } = deps
      const { entry } = request
      if (approvals === undefined) throw new Error(approvalMissing(entry.name))
      const snapshot = await readSnapshot(request)
      const account =
        request.connection === undefined ? undefined : connectionName(request.connection)
      const title = describe(entry, request.args, snapshot).title
      const actionId = deps.newId()
      const reason =
        account === undefined
          ? approvalReasonWithoutAccount(entry.connector.name, title)
          : approvalReason(entry.connector.name, account, title)
      let outcome: DshApprovalOutcome
      try {
        outcome = await approvals.request({
          agent: request.agent,
          toolName: entry.name,
          callId: request.callId,
          reason,
          displayReason:
            account === undefined
              ? approvalDisplayReasonWithoutAccount(entry.connector.name, title)
              : approvalDisplayReason(entry.connector.name, account, title),
          signal: request.signal,
        })
      } catch (error) {
        const problem = messageOf(error)
        deps.log(approvalAskFailed(actionId, entry.name, request.callId, reason, problem))
        throw new Error(`${entry.name} could not ask the user for approval: ${problem}`)
      }
      deps.log(approvalAsked(actionId, entry.name, request.callId, reason, outcome))
      if (outcome === "allowed-once") {
        return { kind: "approved", actionId, approvedAt: deps.now(), snapshot }
      }
      return { kind: "refused", reply: approvalRefusedReply(entry.name, outcome) }
    },
  }
}
