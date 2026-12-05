import {
  botSubject,
  type ConnectorSubject,
  type ConnectorSubjectKind,
} from "../../shared/connectors"
import type { ConnectionsFeed } from "../connections-model"
import { type AssignedTo, assignedToBot } from "../connections-view"
import type { MessageKey } from "../i18n"

export interface AccountAssignment {
  readonly subject: ConnectorSubject
  readonly assigned: AssignedTo
  assign(connectionId: string, assigned: boolean): Promise<unknown>
}

export const ASSIGN_LABEL: Readonly<Record<ConnectorSubjectKind, MessageKey>> = {
  bot: "connections.assigned",
  workspace: "workspaceConnectors.assigned",
}

export function botAssignment(
  botId: string,
  connections: Pick<ConnectionsFeed, "assign">,
): AccountAssignment {
  return {
    subject: botSubject(botId),
    assigned: assignedToBot(botId),
    assign: (connectionId, assigned) => connections.assign(botId, connectionId, assigned),
  }
}

export function signInSubjectOf(assignment: AccountAssignment | undefined): {
  readonly subject?: ConnectorSubject
} {
  return assignment === undefined ? {} : { subject: assignment.subject }
}
