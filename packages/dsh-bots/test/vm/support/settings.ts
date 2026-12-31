import type { EnvironmentSettings } from "../../../src/vm/host/environment"

const DAY = 24 * 3_600_000

export const VM_SETTINGS: EnvironmentSettings = {
  stateDir: "/state",
  owner: "owner-a",
  orphanGraceMs: 7 * DAY,
  instancePrefix: "dsh-bot-",
  hostAliasPrefix: "dsh-bot-",
  image: "dsh-bot-base",
  rootDiskGiB: 16,
  guestUser: "bot",
  workspace: "/home/bot/workspace",
  guestProxy: { node: "/node", script: "/lib/guest-proxy.js", socket: "/state/run/guest.sock" },
  guestRipgrep: "/usr/bin/rg",
  guestNode: "/usr/bin/node",
  helper: "/opt/helper.js",
  helperHash: "a".repeat(64),
  ptcBootstrap: "/opt/ptc/process.js",
  ptcBootstrapHash: "b".repeat(64),
  programImages: "/home/bot/.cache/dsh-bots/program-images",
  ptcTimeoutMs: 600_000,
  ptcMaxTimeoutMs: 3_600_000,
  requestTimeoutMs: 30_000,
  readyTimeoutMs: 10_000,
  probeIntervalMs: 1_000,
  maxConcurrentProvisions: 2,
}
