import type { ExitLinkRecord } from "@loutres/dsh-bot-core"
import type { Attachment, InstanceStatus } from "../backend/contract"
import type { HostQuestion, RunInGateway } from "./contract"
import type { GatewayWiring } from "./nics"
import type { PresentExits } from "./registry"
import type { RouteFacts } from "./route"
import type { Verdict } from "./verdict"

export interface ExitProject {
  readonly uplink: string
  readonly networks: readonly string[]
  readonly phoneNetworks: readonly string[]
  readonly confirmed: string | undefined
}

export interface ExitsHere extends PresentExits {
  readonly foreignNetworks: readonly string[]
  readonly leaving: readonly string[]
  readonly macs: ReadonlyMap<string, string>
}

export interface GatewayWish extends GatewayWiring {
  readonly publicKey: string
}

export interface GatewaySpec extends GatewayWish {
  readonly owner: string
  readonly image: string
}

export interface GatewayVm {
  readonly status: InstanceStatus
  readonly macs: Readonly<Record<string, string>>
}

export interface ExitHost {
  project(signal?: AbortSignal): Promise<ExitProject>
  present(owner: string, signal?: AbortSignal): Promise<ExitsHere>
  facts(vm: string, signal?: AbortSignal): Promise<RouteFacts | undefined>
  setAutostart(vm: string, on: boolean, signal?: AbortSignal): Promise<void>
  rewire(vm: string, attachment: Attachment, signal?: AbortSignal): Promise<void>
  verify(vm: string, attachment: Attachment, signal?: AbortSignal): Promise<Verdict>
  gateway(exitId: string, owner: string, signal?: AbortSignal): Promise<GatewayVm | undefined>
  createGateway(spec: GatewaySpec, signal?: AbortSignal): Promise<void>
  wireGateway(wish: GatewayWish, signal?: AbortSignal): Promise<void>
  verifyGateway(wiring: GatewayWiring, signal?: AbortSignal): Promise<Verdict>
  tagGateway(exitId: string, publicKey: string, signal?: AbortSignal): Promise<void>
  leaveGateway(exitId: string, owner: string, signal?: AbortSignal): Promise<void>
  startGateway(exitId: string, signal?: AbortSignal): Promise<void>
  stopGateway(exitId: string, signal?: AbortSignal): Promise<void>
  removeGateway(exitId: string, owner: string, signal?: AbortSignal): Promise<void>
  hostQuestion(links: readonly ExitLinkRecord[], signal?: AbortSignal): Promise<HostQuestion>
  runner(exitId: string): RunInGateway
}
