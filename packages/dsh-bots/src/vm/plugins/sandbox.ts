import type { Context } from "@deepseek-ai/cordis"
import {
  type ConfinedArgv,
  type SandboxPolicy,
  SandboxProvider,
  SandboxUnavailableError,
} from "@deepseek-ai/dsh-sandbox"

export const NO_CONFINEMENT =
  "a bot's VM is its boundary: bot-vm runs every program there with danger-full-access and confines nothing inside the VM"

export default class BotVmSandbox extends SandboxProvider {
  constructor(ctx: Context) {
    super(ctx)
  }

  override async confine(_argv: readonly string[], policy: SandboxPolicy): Promise<ConfinedArgv> {
    throw new SandboxUnavailableError(policy.mode, NO_CONFINEMENT)
  }
}
