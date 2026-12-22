import { ACTIONS_ENTRY_ID, NOTES_ENTRY_ID, SESSION_LOG_ENTRY_ID } from "../shell-menu"
import type { SidePanel } from "./side-panels"

export interface EscapeKey {
  readonly key: string
  readonly defaultPrevented: boolean
  readonly isComposing: boolean
}

export interface EscapeTarget {
  readonly editable: boolean
  readonly withinShell: boolean
}

export interface EscapeState {
  readonly panelOpen: boolean
  readonly covered: boolean
}

export function closesOnEscape(
  event: EscapeKey,
  target: EscapeTarget,
  state: EscapeState,
): boolean {
  return (
    event.key === "Escape" &&
    !event.defaultPrevented &&
    !event.isComposing &&
    !target.editable &&
    target.withinShell &&
    state.panelOpen &&
    !state.covered
  )
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"])

export function escapeTargetOf(
  target: EventTarget | null,
  shell: HTMLElement | null,
): EscapeTarget {
  if (!(target instanceof HTMLElement)) return { editable: false, withinShell: false }
  return {
    editable: EDITABLE_TAGS.has(target.tagName) || target.isContentEditable,
    withinShell: target.tagName === "BODY" || (shell?.contains(target) ?? false),
  }
}

export function panelEntryId(panel: SidePanel): string {
  switch (panel.kind) {
    case "notes":
      return NOTES_ENTRY_ID
    case "actions":
      return ACTIONS_ENTRY_ID
    case "session-log":
      return SESSION_LOG_ENTRY_ID
    case "connector":
      return `connector:${panel.connectorId}`
  }
}
