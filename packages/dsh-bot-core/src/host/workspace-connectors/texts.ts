export const MAY_ASK = "Before it runs, it may ask the user for approval."

export const WORKSPACE_SETTINGS = "the Workspace's settings in dsh-bots"

export const notInWorkspace = (name: string) =>
  `${name} works only in the sessions of a Workspace that has it turned on`

export const notAvailableNow = (name: string) => `${name} is not available in this Workspace now`

export const disallowedFor = (name: string, account: string) =>
  `${name} is not available in this Workspace as ${account}: the user disallowed it for that account in ${WORKSPACE_SETTINGS}`

export const approvalNotYet = (name: string) =>
  `${name} needs the user's approval before it runs, and approval in Workspace sessions is not available yet, so it did not run. The user can set this tool to Allow for this Workspace in ${WORKSPACE_SETTINGS}.`

export const accountsDescription = (connector: { readonly id: string; readonly name: string }) =>
  `List the ${connector.name} accounts you may act as in this Workspace, each with whether it can be used now. Every ${connector.id}_* tool takes one of them as "account".`
