import type { ConnectorJsonObject, ToolResult } from "@loutres/dsh-connectors/contract"
import {
  type DeviceRun,
  type DeviceTool,
  type DeviceToolDeps,
  deviceTool,
  requireBotInControl,
} from "../../../android-device"
import type { PhoneView } from "../../shared/pool"
import type { PhoneDesk } from "../desk"

const MAX_REASON = 500
const ASK = { waitMs: 60_000, ttlMs: 7 * 24 * 60 * 60_000 } as const

const TRUST =
  "This bot uses a VPN exit. Lend the phone only to a bot you trust: it can connect the phone around the VPN, and DSH finds that only at its next check."

type LendingFacts = {
  readonly free: number
  readonly exit: boolean
}

const ASSIGNMENTS = {
  setup: "being_prepared",
  reset: "being_prepared",
  free: "none",
  leased: "assigned",
  kept: "released",
  broken: "out_of_service",
  retired: "out_of_service",
} as const satisfies Record<PhoneView["stage"], string>

async function usability(desk: PhoneDesk, run: DeviceRun): Promise<ConnectorJsonObject> {
  if (desk.inUse(run.target.id)) return { usable: true, in_use: true }
  try {
    const device = await run.attachment.device.status(run.signal)
    return { usable: true, device: { ...device } }
  } catch (error) {
    return { usable: false, problem: error instanceof Error ? error.message : String(error) }
  }
}

function statusTool(desk: PhoneDesk, deps: DeviceToolDeps): DeviceTool {
  return deviceTool(
    {
      name: "status",
      kind: "observe",
      description:
        "Whether the bot has a real Android phone (assignment: none, waiting, being_prepared, assigned, released with its data kept, or out_of_service), whether it can be used now and why not, in_use while another call operates it, its battery, Android version, screen size and the app in front. This phone is another device than the android connector's emulator.",
      parameters: {},
      stopped: true,
      title: "Read the state of the bot's phone?",
      async run(_args, run) {
        const phone = desk.phoneOf(run.target.id)
        if (phone === undefined) {
          return { data: { assignment: desk.waits(run.target.id) ? "waiting" : "none" } }
        }
        const facts = { assignment: ASSIGNMENTS[phone.stage], model: phone.model }
        if (phone.stage !== "leased") return { data: facts }
        const use = await usability(desk, run)
        return { data: { ...facts, battery: phone.battery, ...use } }
      },
    },
    deps,
  )
}

function checkedReason(reason: string): string {
  const text = reason.trim()
  if (text.length === 0 || text.length > MAX_REASON) {
    throw new Error(`reason must have 1 to ${MAX_REASON} characters`)
  }
  return text
}

async function give(desk: PhoneDesk, botId: string, reason: string): Promise<ToolResult> {
  if ((await desk.request(botId, reason)) === "waiting") {
    return {
      text: "The owner agreed, but no phone is free. The bot waits for one and gets it as soon as it is free; nothing tells you then, so read phone_status later.",
    }
  }
  return {
    text: "The bot has a phone now. Read phone_status: the owner may still have to connect its network.",
  }
}

const factsOf = ({ free, exit }: LendingFacts) => [
  { label: "Free phones", value: String(free) },
  ...(exit ? [{ label: "Warning", value: TRUST }] : []),
]

function requestTool(desk: PhoneDesk): DeviceTool {
  return {
    name: "request",
    description:
      "Ask the owner to lend the bot a real Android phone, for what the emulator cannot do (apps that check for a real device). There are few phones, one per bot at most. The bot keeps the phone until phone_release. A phone the bot released comes back with its data, unless another bot got it since.",
    parameters: {
      reason: {
        type: "string",
        required: true,
        description: "What the bot needs a real phone for, for the owner to read.",
      },
    },
    permission: { default: "ask" },
    ask: ASK,
    async snapshot(args, run) {
      checkedReason(String(args.reason))
      desk.checkRequest(run.target.id)
      return {
        free: desk.view().phones.filter((phone) => phone.stage === "free").length,
        exit: desk.usesExit(run.target.id),
      }
    },
    preview: (args, snapshot) => ({
      title: "Lend the bot a real phone?",
      fields: [
        { label: "Reason", value: String(args.reason) },
        ...(snapshot === undefined ? [] : factsOf(snapshot as LendingFacts)),
      ],
    }),
    async recheck(_args, run) {
      try {
        desk.checkRequest(run.target.id)
        return { proceed: true }
      } catch (error) {
        return { proceed: false, reason: error instanceof Error ? error.message : String(error) }
      }
    },
    execute: (args, run) => give(desk, run.target.id, checkedReason(String(args.reason))),
  }
}

function releaseTool(desk: PhoneDesk, { control, wording }: DeviceToolDeps): DeviceTool {
  return {
    name: "release",
    description:
      "Give the bot's phone back when it is not needed any more. The phone goes offline and keeps the bot's apps and data until the owner gives it to another bot, which erases them. Getting it back needs phone_request.",
    parameters: {},
    permission: { default: "allow" },
    exclusive: "screen",
    preview: () => ({ title: "Give the bot's phone back?", fields: [] }),
    async execute(_args, run) {
      requireBotInControl(control, run.target.id, wording)
      await desk.release(run.target.id)
      return {
        text: "Released. The phone keeps the bot's data until the owner gives it to another bot.",
      }
    },
  }
}

export function assignmentTools(desk: PhoneDesk, deps: DeviceToolDeps): readonly DeviceTool[] {
  return [statusTool(desk, deps), requestTool(desk), releaseTool(desk, deps)]
}
