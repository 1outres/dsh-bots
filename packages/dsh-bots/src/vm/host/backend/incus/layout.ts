import { AUTOSTART, botExitNic, EXIT_TAG } from "../../exit/nics"
import type { Attachment, InstanceShape } from "../contract"
import type { IncusDeclaration } from "./check"
import type { IncusDevice } from "./client"
import { NIC_DEVICE, ROOT_DEVICE, WORKSPACE_DEVICE } from "./devices"
import { gibText, resourceConfigOf } from "./sizes"

export const WORKSPACE_BY_ID = `/dev/disk/by-id/scsi-0QEMU_QEMU_HARDDISK_incus_${WORKSPACE_DEVICE}`

export interface InstanceLayout {
  readonly config: Readonly<Record<string, string>>
  readonly devices: Readonly<Record<string, IncusDevice>>
}

export const nicOf = (attachment: Attachment, network: string): IncusDevice =>
  attachment.kind === "exit"
    ? botExitNic(attachment.network)
    : {
        type: "nic",
        name: NIC_DEVICE,
        network,
        "security.port_isolation": "true",
        "security.mac_filtering": "true",
        "security.ipv4_filtering": "true",
      }

const routeConfigOf = (attachment: Attachment): Readonly<Record<string, string>> =>
  attachment.kind === "exit" ? { [EXIT_TAG]: attachment.exitId } : { [AUTOSTART]: "true" }

export function layoutOf(
  shape: InstanceShape,
  declaration: Pick<IncusDeclaration, "pool" | "network">,
): InstanceLayout {
  const { pool, network } = declaration
  return {
    config: {
      ...resourceConfigOf(shape.resources),
      "security.guestapi": "false",
      "security.secureboot": "false",
      ...routeConfigOf(shape.attachment),
    },
    devices: {
      [ROOT_DEVICE]: { type: "disk", path: "/", pool, size: gibText(shape.resources.rootDiskGiB) },
      [NIC_DEVICE]: nicOf(shape.attachment, network),
      [WORKSPACE_DEVICE]: { type: "disk", pool, source: shape.workspace },
    },
  }
}
