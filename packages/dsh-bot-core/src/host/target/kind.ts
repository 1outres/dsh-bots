import type {
  Admission,
  AdmissionRequest,
  ApprovalBroker,
  Disposer,
  EscalationRequest,
  Permission,
  TargetCapabilities,
  TargetKind,
  TargetRef,
  TargetView,
} from "@loutres/dsh-connectors/contract"
import { BOT_SESSION_CLASSES } from "./sessions"

export type EnvironmentState =
  | { readonly ready: true; readonly generation: string }
  | { readonly ready: false; readonly reason: string }

export interface BotTargets {
  list(): readonly TargetView[]
  subscribe(listener: () => void): Disposer
}

export interface BotTargetKindDeps {
  readonly targets: BotTargets
  readonly capabilities: (target: TargetRef) => TargetCapabilities
  readonly environmentState: (botId: string) => EnvironmentState
  readonly admit: (request: AdmissionRequest) => Admission
  readonly escalate: (request: EscalationRequest) => Permission
  readonly broker: ApprovalBroker
}

export function createBotTargetKind(deps: BotTargetKindDeps): TargetKind {
  return {
    id: "bot",
    name: { en: "Bot", ja: "ボット" },
    ownsScope: true,
    surface: { kind: "self" },
    approval: { kind: "deferred", broker: deps.broker },
    sessionClasses: BOT_SESSION_CLASSES,
    list: () => deps.targets.list(),
    subscribe: (listener) => deps.targets.subscribe(listener),
    capabilities: (target) => deps.capabilities(target),
    generation(target) {
      const state = deps.environmentState(target.id)
      return state.ready ? state.generation : { unavailable: state.reason }
    },
    admit: (request) => deps.admit(request),
    escalate: (request) => deps.escalate(request),
  }
}
