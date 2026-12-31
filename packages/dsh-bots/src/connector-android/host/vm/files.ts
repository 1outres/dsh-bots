import type { VmUser } from "../../../vm-agent"
import {
  AGENT_DIR,
  androidHome,
  avdHome,
  ENV_FILE,
  HELPER_DIR,
  KVM_RULE,
  LIB_DIR,
  SDK_DIR,
  USER_UNIT_DIR,
} from "./layout"

export interface VmSourceFile {
  readonly path: string
  readonly data: Uint8Array
}

export interface InstalledFile {
  readonly target: string
  readonly mode: number
  readonly data: Uint8Array
}

const PLACEMENTS = [
  { from: "agent/dsh_android_agent/", to: `${AGENT_DIR}/dsh_android_agent/`, mode: 0o644 },
  { from: "agent/dsh_android_device/", to: `${AGENT_DIR}/dsh_android_device/`, mode: 0o644 },
  { from: "agent/", to: `${AGENT_DIR}/`, mode: 0o644 },
  { from: "helper/", to: `${HELPER_DIR}/`, mode: 0o644 },
  { from: "bin/", to: `${LIB_DIR}/`, mode: 0o755 },
  { from: "systemd/", to: `${USER_UNIT_DIR}/`, mode: 0o644 },
] as const

const PLAIN_PATH = /^\/[A-Za-z0-9._/-]+$/

export function placementOf(path: string): { readonly target: string; readonly mode: number } {
  for (const { from, to, mode } of PLACEMENTS) {
    const name = path.startsWith(from) ? path.slice(from.length) : ""
    if (name !== "" && !name.includes("/")) return { target: to + name, mode }
  }
  throw new Error(`vm/${path} has no place in the bot's environment`)
}

function environmentText(workspace: string): string {
  if (!PLAIN_PATH.test(workspace)) {
    throw new Error(`the workspace ${JSON.stringify(workspace)} is not a plain absolute path`)
  }
  return [
    `HOME="${androidHome(workspace)}"`,
    `ANDROID_AVD_HOME="${avdHome(workspace)}"`,
    `ANDROID_SDK_ROOT="${SDK_DIR}"`,
    "",
  ].join("\n")
}

export function installedFiles(
  sources: readonly VmSourceFile[],
  user: VmUser,
  workspace: string,
): readonly InstalledFile[] {
  const encoder = new TextEncoder()
  return [
    ...sources.map((source) => ({ ...placementOf(source.path), data: source.data })),
    { target: ENV_FILE, mode: 0o644, data: encoder.encode(environmentText(workspace)) },
    {
      target: KVM_RULE,
      mode: 0o644,
      data: encoder.encode(`KERNEL=="kvm", OWNER="${user.name}"\n`),
    },
  ]
}
