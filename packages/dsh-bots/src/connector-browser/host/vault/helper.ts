import type { VaultKit } from "@loutres/dsh-bot-core"
import type { BotEnvironment } from "@loutres/dsh-bot-core/capabilities"
import { type SecretHelperRun, startSecretHelper } from "../helper/run"
import { type HelperReply, parseReply } from "./protocol"

export type VaultHelperRun = Omit<SecretHelperRun, "next"> & {
  next(): Promise<HelperReply>
}

export async function startHelper(
  environment: BotEnvironment,
  script: string,
  signal: AbortSignal,
  kit: VaultKit,
): Promise<VaultHelperRun> {
  const run = await startSecretHelper(environment, script, signal, kit)
  return {
    ...run,
    async next() {
      return parseReply(await run.next())
    },
  }
}
