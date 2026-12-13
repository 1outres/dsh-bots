import type { Socket } from "node:net"
import { type Context, Service } from "@deepseek-ai/cordis"
import type BotVmSsh from "./ssh"

function sshOf(ctx: Context): BotVmSsh {
  const ssh = ctx.get("ssh") as BotVmSsh | undefined
  if (ssh === undefined) throw new Error(`the "ssh" service is not available; inject it`)
  return ssh
}

export default class BotVmGuestTcp extends Service {
  static inject = ["ssh"]

  constructor(ctx: Context) {
    super(ctx, "guestTcp")
  }

  open(port: number, signal?: AbortSignal): Promise<Socket> {
    return sshOf(this.ctx).connectTcp(port, signal)
  }
}
