import type { ExitLinkRecord } from "@loutres/dsh-bot-core"
import { commandRunner } from "../../exit/command"
import type { ExitHost, GatewaySpec, GatewayWish } from "../../exit/host"
import {
  AUTOSTART,
  autostart,
  effectiveNics,
  GATEWAY_LEAVING_TAG,
  GATEWAY_TAG,
  gatewayNameOf,
  gatewayNics,
  gatewayTags,
  networkOf,
  rewired,
} from "../../exit/nics"
import { botFactsOf, gatewayFactsOf } from "../../exit/registry"
import { routeFactsOf } from "../../exit/route"
import { judgeGatewayNics, judgeNic } from "../../exit/verdict"
import { listOf } from "../../lists"
import type { Attachment } from "../contract"
import { CONFIG_BOT_ID, CONFIG_OWNER } from "../tags"
import {
  EXIT_NETWORKS_KEY,
  EXIT_RULES_KEY,
  type IncusDeclaration,
  PHONE_NETWORKS_KEY,
} from "./check"
import type { IncusClient, IncusInstance } from "./client"
import { NIC_DEVICE, ROOT_DEVICE } from "./devices"
import { nicOf } from "./layout"
import { statusOf } from "./status"

const GATEWAY_CONFIG = {
  "limits.cpu": "1",
  "limits.memory": "512MiB",
  "security.guestapi": "false",
  "security.secureboot": "false",
} as const
const GATEWAY_DISK = "4GiB"

export interface IncusExitsDeps {
  readonly incus: IncusClient
  declaration(signal?: AbortSignal): Promise<IncusDeclaration>
}

const tagged = (value: string | undefined) => value !== undefined && value !== ""
const macKey = (device: string) => `volatile.${device}.hwaddr`

function macsOf(instance: IncusInstance): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.keys(instance.devices).flatMap((device) => {
      const mac = instance.config[macKey(device)]
      return tagged(mac) ? [[device, mac as string]] : []
    }),
  )
}

export function createIncusExits({ incus, declaration }: IncusExitsDeps): ExitHost {
  async function required(name: string, signal?: AbortSignal): Promise<IncusInstance> {
    const found = await incus.instance(name, signal)
    if (found === undefined) throw new Error(`Incus instance "${name}" disappeared`)
    return found
  }

  async function ownGateway(
    exitId: string,
    owner: string,
    signal?: AbortSignal,
  ): Promise<IncusInstance | undefined> {
    const name = gatewayNameOf(exitId)
    const found = await incus.instance(name, signal)
    if (found === undefined) return undefined
    if (found.config[GATEWAY_TAG] !== exitId || found.config[CONFIG_OWNER] !== owner) {
      throw new Error(
        `the VM "${name}" exists but was not created by this installation; rename or delete it`,
      )
    }
    return found
  }

  const wishConfig = ({ exitId, publicKey }: GatewayWish) => ({
    ...gatewayTags(exitId, publicKey),
    [GATEWAY_LEAVING_TAG]: "",
  })

  return {
    async project(signal) {
      const config = await incus.projectConfig(signal)
      const { network } = await declaration(signal)
      return {
        uplink: network,
        networks: listOf(config[EXIT_NETWORKS_KEY]),
        phoneNetworks: listOf(config[PHONE_NETWORKS_KEY]),
        confirmed: config[EXIT_RULES_KEY],
      }
    },

    async present(owner, signal) {
      const [config, all] = await Promise.all([
        incus.projectConfig(signal),
        incus.instances(signal),
      ])
      const own = all.filter((instance) => instance.config[CONFIG_OWNER] === owner)
      const gateways = own.filter((instance) => tagged(instance.config[GATEWAY_TAG]))
      const bots = own.filter((instance) => tagged(instance.config[CONFIG_BOT_ID]))
      const known = new Set([...gateways, ...bots])
      const foreignNetworks = all
        .filter((instance) => !known.has(instance))
        .flatMap(effectiveNics)
        .flatMap((nic) => networkOf(nic) ?? [])
      const leaving = gateways.filter((instance) => instance.config[GATEWAY_LEAVING_TAG] === "true")
      return {
        gateways: gateways.map(gatewayFactsOf),
        bots: bots.map(botFactsOf),
        exitNetworks: listOf(config[EXIT_NETWORKS_KEY]),
        phoneNetworks: listOf(config[PHONE_NETWORKS_KEY]),
        foreignNetworks: [...new Set(foreignNetworks)],
        leaving: leaving.map((instance) => gatewayFactsOf(instance).exitId),
        macs: new Map(
          bots.flatMap((instance) => {
            const mac = instance.config[macKey(NIC_DEVICE)]
            return tagged(mac)
              ? [[instance.config[CONFIG_BOT_ID] as string, mac as string] as const]
              : []
          }),
        ),
      }
    },

    async facts(vm, signal) {
      const found = await incus.instance(vm, signal)
      return found === undefined ? undefined : routeFactsOf(found)
    },

    async setAutostart(vm, on, signal) {
      const { config } = autostart(on)
      if ((await required(vm, signal)).config[AUTOSTART] === config[AUTOSTART]) return
      await incus.patchConfig(vm, config, signal)
    },

    async rewire(vm, attachment: Attachment, signal) {
      const found = await required(vm, signal)
      if (found.status !== "Stopped") {
        throw new Error(`the VM "${vm}" runs, so its route cannot change`)
      }
      const { network } = await declaration(signal)
      const exitId = attachment.kind === "exit" ? attachment.exitId : null
      await incus.update(vm, rewired({ exitId, nic: nicOf(attachment, network) }), signal)
    },

    async verify(vm, attachment, signal) {
      const { network } = await declaration(signal)
      return judgeNic(await required(vm, signal), nicOf(attachment, network))
    },

    async gateway(exitId, owner, signal) {
      const found = await ownGateway(exitId, owner, signal)
      return found === undefined
        ? undefined
        : { status: statusOf(found.status), macs: macsOf(found) }
    },

    async createGateway(spec: GatewaySpec, signal) {
      const { pool } = await declaration(signal)
      await incus.create(
        {
          name: gatewayNameOf(spec.exitId),
          description: `dsh bots: the VPN exit ${spec.exitId}`,
          image: spec.image,
          profiles: [],
          config: {
            ...GATEWAY_CONFIG,
            ...autostart(true).config,
            ...wishConfig(spec),
            [CONFIG_OWNER]: spec.owner,
          },
          devices: {
            [ROOT_DEVICE]: { type: "disk", path: "/", pool, size: GATEWAY_DISK },
            ...gatewayNics(spec),
          },
          start: false,
        },
        signal,
      )
    },

    async wireGateway(wish, signal) {
      const name = gatewayNameOf(wish.exitId)
      const found = await required(name, signal)
      const wanted = gatewayNics(wish)
      const removedDevices = Object.keys(found.devices).filter(
        (device) => device !== ROOT_DEVICE && wanted[device] === undefined,
      )
      await incus.update(
        name,
        { config: wishConfig(wish), devices: wanted, removedDevices },
        signal,
      )
    },

    async verifyGateway(wiring, signal) {
      return judgeGatewayNics(await required(gatewayNameOf(wiring.exitId), signal), wiring)
    },

    tagGateway: (exitId, publicKey, signal) =>
      incus.patchConfig(
        gatewayNameOf(exitId),
        { ...gatewayTags(exitId, publicKey), [GATEWAY_LEAVING_TAG]: "" },
        signal,
      ),

    async leaveGateway(exitId, owner, signal) {
      if ((await ownGateway(exitId, owner, signal)) === undefined) return
      await incus.patchConfig(gatewayNameOf(exitId), { [GATEWAY_LEAVING_TAG]: "true" }, signal)
    },

    startGateway: (exitId, signal) => incus.setState(gatewayNameOf(exitId), "start", signal),
    stopGateway: (exitId, signal) => incus.setState(gatewayNameOf(exitId), "stop", signal),

    async removeGateway(exitId, owner, signal) {
      if ((await ownGateway(exitId, owner, signal)) === undefined) return
      await incus.destroy(gatewayNameOf(exitId), signal)
    },

    async hostQuestion(links: readonly ExitLinkRecord[], signal) {
      const { network } = await declaration(signal)
      const [uplink, ...bridges] = await Promise.all(
        [network, ...links.map((link) => link.network)].map((name) =>
          incus.networkState(name, signal),
        ),
      )
      return {
        addresses: uplink?.ipv4 ?? [],
        bridges: links.map(({ slot }, index) => ({
          slot,
          mac: (bridges[index] as { readonly mac: string }).mac,
        })),
      }
    },

    runner: (exitId) => commandRunner(incus, gatewayNameOf(exitId)),
  }
}
