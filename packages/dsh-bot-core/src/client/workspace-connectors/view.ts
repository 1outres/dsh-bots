import { workspaceSubject } from "../../shared/connectors"
import type {
  WorkspaceConnectorChange,
  WorkspaceConnectorsSnapshot,
  WorkspaceConnectorView,
} from "../../shared/workspace-connectors"
import type { AccountAssignment } from "../accounts/assignment"
import { assignedAmong } from "../connections-view"
import { type SettingEdit, settingsChange } from "../connector-form"
import type { WorkspaceConnectorsOperations } from "./model"

export const workspaceConnectorChange = (
  view: WorkspaceConnectorView,
  edit: SettingEdit,
): WorkspaceConnectorChange => settingsChange(view, edit)

export const needsAccount = (view: WorkspaceConnectorView): boolean =>
  view.enabled && view.connector.connections !== undefined && view.accounts.length === 0

export function assignedConnections(snapshot: WorkspaceConnectorsSnapshot): ReadonlySet<string> {
  return new Set(
    snapshot.connectors.flatMap((view) => view.accounts.map((account) => account.connectionId)),
  )
}

export function workspaceAssignment(
  snapshot: WorkspaceConnectorsSnapshot,
  feed: Pick<WorkspaceConnectorsOperations, "setGrant">,
): AccountAssignment {
  return {
    subject: workspaceSubject(snapshot.workspaceId),
    assigned: assignedAmong(assignedConnections(snapshot)),
    assign: (connectionId, granted) => feed.setGrant(connectionId, granted),
  }
}
