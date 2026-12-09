import type { ConnectorToolReply } from "../connectors/texts"
import type { DshApprovalOutcome, DshLocalized } from "../interactions/dsh"

export const MAY_ASK = "Before it runs, it may ask the user for approval."

export const WORKSPACE_SETTINGS = "the Workspace's settings in dsh-bots"

export const notInWorkspace = (name: string) =>
  `${name} works only in the sessions of a Workspace that has it turned on`

export const notAvailableNow = (name: string) => `${name} is not available in this Workspace now`

export const disallowedFor = (name: string, account: string) =>
  `${name} is not available in this Workspace as ${account}: the user disallowed it for that account in ${WORKSPACE_SETTINGS}`

export const disallowedWithoutAccount = (name: string) =>
  `${name} is not available in this Workspace: the user disallowed it in ${WORKSPACE_SETTINGS}`

export const approvalReason = (connectorName: string, account: string, title: string) =>
  `${connectorName} as ${account}: ${title}`

export const approvalReasonWithoutAccount = (connectorName: string, title: string) =>
  `${connectorName}: ${title}`

export const approvalDisplayReason = (
  connectorName: string,
  account: string,
  title: string,
): DshLocalized => ({
  en: approvalReason(connectorName, account, title),
  ja: `${connectorName}（${account} として）: ${title}`,
})

export const approvalDisplayReasonWithoutAccount = (
  connectorName: string,
  title: string,
): DshLocalized => ({
  en: approvalReasonWithoutAccount(connectorName, title),
  ja: `${connectorName}: ${title}`,
})

export const approvalAsked = (
  actionId: string,
  name: string,
  callId: string,
  reason: string,
  outcome: DshApprovalOutcome,
) =>
  `bot-core: connector approval "${actionId}" asked for ${name} in call ${callId}: ${reason}. The answer was ${outcome}.`

export const approvalAskFailed = (
  actionId: string,
  name: string,
  callId: string,
  reason: string,
  problem: string,
) =>
  `bot-core: connector approval "${actionId}" asked for ${name} in call ${callId}: ${reason}. The question failed: ${problem}.`

type ApprovalRefusal = Exclude<DshApprovalOutcome, "allowed-once">

const REFUSAL_TEXTS: Readonly<Record<ApprovalRefusal, (name: string) => string>> = {
  rejected: (name) =>
    `${name} did not run: it needs the user's approval, and the user did not give it. Approval prompts may be turned off in this session.`,
  cancelled: (name) =>
    `${name} did not run: the question for the user's approval was withdrawn before they answered.`,
  unavailable: (name) =>
    `${name} did not run: DeepSeek Harness could not ask the user for approval, and ${name} never runs without the user's approval.`,
}

export const approvalRefusedReply = (
  name: string,
  outcome: ApprovalRefusal,
): ConnectorToolReply => ({
  text: REFUSAL_TEXTS[outcome](name),
  data: { status: "not-run", reason: outcome },
})

export const approvalMissing = (name: string) =>
  `${name} needs the user's approval before it runs, but this DeepSeek Harness has no approval service, so it did not run.`

export const accountsDescription = (connector: { readonly id: string; readonly name: string }) =>
  `List the ${connector.name} accounts you may act as in this Workspace, each with whether it can be used now. Every ${connector.id}_* tool takes one of them as "account".`
