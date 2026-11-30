import type { BotConnectorToolDefinition } from "@1outres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import type { MailToolsOptions } from "./context"
import { draftTools } from "./draft-tools"
import { organizingTools } from "./organizing-tools"
import { readingTools } from "./reading-tools"
import { sendingTools } from "./sending-tools"

export function mailTools<H extends MailAccount>(
  options: MailToolsOptions,
): BotConnectorToolDefinition<undefined, H>[] {
  return [
    ...readingTools<H>(options),
    ...organizingTools<H>(options),
    ...draftTools<H>(options),
    ...sendingTools<H>(options),
  ]
}
