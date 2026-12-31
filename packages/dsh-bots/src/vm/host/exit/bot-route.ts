import {
  type BotExitRecords,
  type BotRouteRecord,
  EnvironmentHeldError,
} from "@loutres/dsh-bot-core"
import type { Attachment, VmBackend } from "../backend/contract"
import { botCheckOf } from "./bot-check"
import type { CommandAnswer } from "./contract"
import type { ExitHost } from "./host"
import { type ExitManager, ExitUnavailable } from "./manager"
import { decideRoute, onItsRoute, type RouteFacts, routeReadingOf } from "./route"
import { runSwitch, type SwitchOutcome } from "./switch"
import { combined, judgeBot, type Verdict } from "./verdict"

const HALT_MS = 120_000

export interface BotExits extends Pick<ExitManager, "reserve" | "open" | "tidy" | "state"> {
  readonly records: Pick<BotExitRecords, "exits" | "route" | "holdBot">
}

export interface BotVm {
  readonly botId: string
  readonly name: string
  readonly backend: VmBackend
  reachable(signal?: AbortSignal): Promise<void>
  probe(signal?: AbortSignal): Promise<CommandAnswer>
}

export interface BotRoutesDeps {
  readonly exits: BotExits
  log(message: string): void
}

export interface BotRoutes {
  settle(vm: BotVm, record: BotRouteRecord | null, signal?: AbortSignal): Promise<Attachment>
  beforeStart(
    vm: BotVm,
    attachment: ExitAttachment,
    running: boolean,
    signal?: AbortSignal,
  ): Promise<string>
  confirm(
    vm: BotVm,
    attachment: ExitAttachment,
    address: string,
    signal?: AbortSignal,
  ): Promise<string>
  release(botId: string, attachment: Attachment | undefined): Promise<void>
  settled(vm: BotVm, attachment: Attachment): Promise<void>
  standing(botId: string): boolean
  wiringProblem(vm: Pick<BotVm, "botId" | "name" | "backend">): Promise<string | undefined>
  refusal(
    vm: Pick<BotVm, "botId" | "name" | "backend">,
    signal?: AbortSignal,
  ): Promise<string | undefined>
}

export type ExitAttachment = Extract<Attachment, { readonly kind: "exit" }>

const DIRECT: Attachment = { kind: "direct" }
const WITHOUT_EXITS: RouteFacts = { exitId: null, networks: [] }
const PASS: Verdict = { kind: "pass" }
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createBotRoutes({ exits, log }: BotRoutesDeps): BotRoutes {
  const { records } = exits
  function requireHost({ backend }: BotVm): ExitHost {
    if (backend.exits === undefined) {
      throw new EnvironmentHeldError(`${backend.where} cannot have VPN exits`)
    }
    return backend.exits
  }

  async function halt(vm: BotVm): Promise<void> {
    const signal = AbortSignal.timeout(HALT_MS)
    const found = await vm.backend.instances.get(vm.name, signal)
    if (found === undefined) return
    const steps = await Promise.allSettled([
      vm.backend.exits?.setAutostart(vm.name, false, signal),
      found.status === "stopped" ? undefined : vm.backend.instances.stop(vm.name, signal),
    ])
    for (const step of steps) if (step.status === "rejected") throw step.reason
  }

  async function stopFor(vm: BotVm, reason: string): Promise<void> {
    log(`stopping ${vm.name}: ${reason}`)
    try {
      await halt(vm)
    } catch (error) {
      throw new Error(`${reason}; its VM could not be stopped: ${messageOf(error)}`)
    }
  }

  async function haltFor(vm: BotVm, reason: string): Promise<never> {
    await stopFor(vm, reason)
    throw new EnvironmentHeldError(`${reason}; its VM was stopped`)
  }

  async function hold(vm: BotVm, reason: string): Promise<never> {
    await records.holdBot(vm.botId, reason)
    return haltFor(vm, `the bot is on hold: ${reason}`)
  }

  async function openFor(
    vm: BotVm,
    { exitId }: ExitAttachment,
    signal?: AbortSignal,
  ): Promise<string> {
    try {
      return await exits.open(exitId, signal)
    } catch (error) {
      if (error instanceof ExitUnavailable && error.kind === "quarantined") {
        return haltFor(vm, error.message)
      }
      throw error
    }
  }

  function attachmentOf(botId: string, exitId: string): ExitAttachment {
    const link = records
      .exits()
      .get(exitId)
      ?.links.find((candidate) => candidate.botId === botId)
    if (link === undefined) {
      throw new EnvironmentHeldError(`the exit "${exitId}" has no network for this bot`)
    }
    return { kind: "exit", exitId, network: link.network }
  }

  async function checkOf(
    vm: BotVm,
    attachment: ExitAttachment,
    address: string,
    signal?: AbortSignal,
  ): Promise<{ readonly verdict: Verdict; readonly stdout: string }> {
    const wiring = await requireHost(vm).verify(vm.name, attachment, signal)
    const { code, stdout, stderr } = await vm.probe(signal)
    if (code !== 0) {
      throw new Error(`the route check inside ${vm.name} failed (exit ${code}): ${stderr.trim()}`)
    }
    const now = exits.state(attachment.exitId)
    if (now.kind !== "up" || now.address !== address) {
      throw new Error("the exit changed while the bot was checked")
    }
    return { verdict: combined([wiring, judgeBot(botCheckOf(stdout), address)]), stdout }
  }

  async function routeVerdict(
    exitId: string,
    signal: AbortSignal,
    opened: (address: string) => void,
  ): Promise<Verdict> {
    try {
      opened(await exits.open(exitId, signal))
      return PASS
    } catch (error) {
      if (!(error instanceof ExitUnavailable)) throw error
      return { kind: error.kind === "quarantined" ? "leak" : "outage", problems: [error.message] }
    }
  }

  async function move(vm: BotVm, to: Attachment, signal: AbortSignal): Promise<SwitchOutcome> {
    const host = requireHost(vm)
    const { instances } = vm.backend
    let address = ""
    return runSwitch(
      {
        checkRoute: async (stage) =>
          to.kind === "direct"
            ? PASS
            : routeVerdict(to.exitId, stage, (found) => {
                address = found
              }),
        disarm: (stage) => host.setAutostart(vm.name, false, stage),
        quiesce: async () => {},
        async stop(stage) {
          const found = await instances.get(vm.name, stage)
          if (found?.status !== "stopped") await instances.stop(vm.name, stage)
        },
        rewire: (stage) => host.rewire(vm.name, to, stage),
        verifyWiring: (stage) => host.verify(vm.name, to, stage),
        start: (stage) => instances.start(vm.name, stage),
        async checkBot(stage) {
          if (to.kind === "direct") return PASS
          await vm.reachable(stage)
          return (await checkOf(vm, to, address, stage)).verdict
        },
        arm: (stage) => host.setAutostart(vm.name, true, stage),
        halt: () => halt(vm),
      },
      signal,
    )
  }

  async function switchTo(vm: BotVm, to: Attachment, signal?: AbortSignal): Promise<Attachment> {
    log(`moving ${vm.name} to ${to.kind === "exit" ? `the exit ${to.exitId}` : "the direct route"}`)
    const outcome = await move(vm, to, signal ?? new AbortController().signal)
    if (outcome.kind === "done") return to
    signal?.throwIfAborted()
    const reason = `the bot could not change its route (${outcome.stage}): ${outcome.reason}`
    if (!outcome.leak) throw new Error(reason)
    if (outcome.stage === "check-route") throw new EnvironmentHeldError(reason)
    return hold(vm, outcome.reason)
  }

  function withoutExits(vm: BotVm, record: BotRouteRecord | null): Attachment {
    if (record === null) {
      throw new EnvironmentHeldError("the bot has no record of its route; choose its route again")
    }
    if (record.hold !== null) {
      throw new EnvironmentHeldError(`the bot is on hold: ${record.hold.reason}`)
    }
    if (record.route.kind === "exit") requireHost(vm)
    return DIRECT
  }

  return {
    async settle(vm, record, signal) {
      const { exits: host, instances } = vm.backend
      const { botId, name } = vm
      const facts =
        host === undefined
          ? (await instances.get(name, signal)) && WITHOUT_EXITS
          : await host.facts(name, signal)
      if (facts !== undefined && !onItsRoute(record, facts, { botId, exits: records.exits() })) {
        await stopFor(vm, "it is not on the route its record names")
      }
      if (host === undefined) return withoutExits(vm, record)
      const route = record?.route
      if (route?.kind === "exit" && record?.hold === null) {
        const exit = records.exits().get(route.exitId)
        if (exit !== undefined && exit.quarantine !== null) {
          const { message } = new ExitUnavailable("quarantined", exit.quarantine.reason)
          return haltFor(vm, message)
        }
        if (exit !== undefined) await exits.reserve(route.exitId, botId, signal)
      }
      const { networks, phoneNetworks } = await host.project(signal)
      const decision = decideRoute(
        routeReadingOf(() => record ?? undefined),
        facts,
        { botId, exits: records.exits(), exitNetworks: [...networks, ...phoneNetworks] },
      )
      switch (decision.kind) {
        case "refuse":
          throw new EnvironmentHeldError(decision.reason)
        case "halt":
          return haltFor(vm, decision.reason)
        case "keep":
          if (decision.route.kind === "exit") {
            const attachment = attachmentOf(botId, decision.route.exitId)
            const wiring = await host.verify(name, attachment, signal)
            if (wiring.kind === "leak") return hold(vm, wiring.problems.join("; "))
            return attachment
          }
          return DIRECT
        case "create":
          return decision.route.kind === "direct"
            ? DIRECT
            : attachmentOf(botId, decision.route.exitId)
        case "switch":
          return switchTo(
            vm,
            decision.to.kind === "direct" ? DIRECT : attachmentOf(botId, decision.to.exitId),
            signal,
          )
      }
    },

    async beforeStart(vm, attachment, running, signal) {
      if (!running) await requireHost(vm).setAutostart(vm.name, false, signal)
      return openFor(vm, attachment, signal)
    },

    async confirm(vm, attachment, address, signal) {
      const { verdict, stdout } = await checkOf(vm, attachment, address, signal)
      if (verdict.kind === "leak") return hold(vm, verdict.problems.join("; "))
      if (verdict.kind === "outage") throw new Error(verdict.problems.join("; "))
      await requireHost(vm).setAutostart(vm.name, true, signal)
      return stdout
    },

    async release(botId, attachment) {
      const current = attachment?.kind === "exit" ? attachment.exitId : undefined
      const old = [...records.exits()].some(
        ([exitId, { links }]) => exitId !== current && links.some((link) => link.botId === botId),
      )
      if (!old) return
      try {
        await exits.tidy()
      } catch (error) {
        log(`could not free the exit network of bot ${botId} yet: ${messageOf(error)}`)
      }
    },

    async settled(vm, attachment) {
      if (attachment.kind === "direct") return
      const { exitId } = attachment
      const quarantine = records.exits().get(exitId)?.quarantine ?? null
      if (quarantine !== null) {
        await haltFor(vm, new ExitUnavailable("quarantined", quarantine.reason).message)
      }
      const state = exits.state(exitId)
      if (state.kind !== "up") {
        throw new ExitUnavailable("down", state.kind === "down" ? state.reason : state.kind)
      }
    },

    standing(botId) {
      const route = records.route(botId)?.route
      if (route?.kind !== "exit") return true
      return (
        records.exits().get(route.exitId)?.quarantine === null &&
        exits.state(route.exitId).kind === "up"
      )
    },

    async wiringProblem({ botId, name, backend }) {
      const route = records.route(botId)?.route
      if (route?.kind !== "exit" || backend.exits === undefined) return undefined
      const wiring = await backend.exits.verify(name, attachmentOf(botId, route.exitId))
      return wiring.kind === "pass" ? undefined : wiring.problems.join("; ")
    },

    async refusal({ botId, name, backend }, signal) {
      const record = records.route(botId) ?? null
      const facts =
        backend.exits === undefined ? WITHOUT_EXITS : await backend.exits.facts(name, signal)
      if (facts === undefined) return `"${name}" is gone`
      if (!onItsRoute(record, facts, { botId, exits: records.exits() })) {
        return `"${name}" is not on the route its record names`
      }
      const quarantine =
        record?.route.kind === "exit" ? records.exits().get(record.route.exitId)?.quarantine : null
      return quarantine === null || quarantine === undefined
        ? undefined
        : new ExitUnavailable("quarantined", quarantine.reason).message
    },
  }
}
