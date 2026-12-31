import { createHash } from "node:crypto"
import type { ConnectorJson } from "@loutres/dsh-connectors/contract"
import {
  apkPath,
  type DeviceRun,
  type DeviceTool,
  type DeviceToolDeps,
  deviceTools,
  type InstallResult,
  type ScreenClock,
} from "../../../android-device"
import type { HumanControl } from "../../../handoff"
import type { PhoneDesk } from "../desk"
import { PHONE_WORDING } from "../wording"
import { assignmentTools } from "./assignment"

const MAX_APK_BYTES = 256 << 20
const BOOT_TIMEOUT_MS = 3 * 60_000

export interface PhoneToolsDeps {
  readonly desk: PhoneDesk
  readonly clock: ScreenClock
  readonly control: HumanControl
  deadline(ms: number): AbortSignal
  withTemporaryApk<T>(data: Uint8Array, use: (path: string) => Promise<T>): Promise<T>
}

const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")

async function readApk(run: DeviceRun, path: string): Promise<Uint8Array> {
  const environment = run.capability("bot.environment")
  return environment.readFile(apkPath(environment.workspace, path), {
    maxBytes: MAX_APK_BYTES,
    signal: run.signal,
  })
}

async function installFromVm(
  deps: PhoneToolsDeps,
  run: DeviceRun,
  path: string,
): Promise<InstallResult> {
  const data = await readApk(run, path)
  if (run.trigger.kind === "approval" && run.trigger.snapshot !== sha256(data)) {
    throw new Error(`${path} changed after the owner approved it; ask again`)
  }
  return deps.withTemporaryApk(data, (file) => run.attachment.device.install(file, run.signal))
}

function withApproval(tool: DeviceTool, desk: PhoneDesk): DeviceTool {
  return {
    ...tool,
    permission: { default: "ask" },
    async snapshot(args: { readonly path?: unknown }, run: DeviceRun) {
      desk.checkUsable(run.target.id)
      return sha256(await readApk(run, String(args.path)))
    },
    preview: (args: { readonly path?: unknown }, snapshot: ConnectorJson | undefined) => ({
      title: "Install this app on the bot's real phone?",
      fields: [
        { label: "File", value: String(args.path) },
        ...(snapshot === undefined ? [] : [{ label: "SHA-256", value: String(snapshot) }]),
      ],
    }),
  } as DeviceTool
}

export function phoneTools(deps: PhoneToolsDeps): readonly DeviceTool[] {
  const shared: DeviceToolDeps = {
    wording: PHONE_WORDING,
    control: deps.control,
    deadline: deps.deadline,
    now: deps.clock.now,
    bootDeadline: () => deps.deadline(BOOT_TIMEOUT_MS),
    installApk: (run, path) => installFromVm(deps, run, path),
  }
  const common = deviceTools(shared).map((tool) =>
    tool.name === "install" ? withApproval(tool, deps.desk) : tool,
  )
  return [...assignmentTools(deps.desk, shared), ...common]
}
