import type { InstanceStatus } from "../contract"

const STATUS: Readonly<Record<string, InstanceStatus>> = {
  Running: "running",
  Stopped: "stopped",
  Frozen: "frozen",
}

export const statusOf = (text: string): InstanceStatus => STATUS[text] ?? "other"
