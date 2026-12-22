import type { BotEnvironmentView } from "../../shared/environment"
import type { MessageKey } from "../i18n"
import type { FeedState } from "../remote-feed"
import type { PillTone } from "../ui"

export type HeaderStateKind = "error" | "vm-failed" | "vm-applying" | "working"

export interface HeaderState {
  readonly kind: HeaderStateKind
  readonly tone: PillTone
  readonly label: MessageKey
}

export interface HeaderStateInput {
  readonly running: boolean
  readonly error: string | undefined
  readonly vm: FeedState<BotEnvironmentView>
}

const STATES: { readonly [Kind in HeaderStateKind]: HeaderState } = {
  error: { kind: "error", tone: "danger", label: "shell.state.error" },
  "vm-failed": { kind: "vm-failed", tone: "danger", label: "shell.state.vmFailed" },
  "vm-applying": { kind: "vm-applying", tone: "busy", label: "shell.state.vmApplying" },
  working: { kind: "working", tone: "busy", label: "shell.state.working" },
}

export function headerState(input: HeaderStateInput): HeaderState | undefined {
  if (input.error !== undefined) return STATES.error
  if (input.vm.status === "ready") {
    switch (input.vm.value.application.state) {
      case "failed":
        return STATES["vm-failed"]
      case "applying":
        return STATES["vm-applying"]
      case "unread":
      case "applied":
        break
    }
  }
  return input.running ? STATES.working : undefined
}

export function sessionName(
  title: string | undefined,
  botName: string,
  isMain: boolean,
  mainLabel: string,
): string | undefined {
  if (title === undefined) return undefined
  if (title === botName) return isMain ? mainLabel : undefined
  return title
}
