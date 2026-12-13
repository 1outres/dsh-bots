import type { BotConnectorRun, BotConnectorToolDefinition } from "@loutres/dsh-bot-core"
import type { MailAccount } from "../access/mailbox"
import type { MailToolsOptions } from "./context"
import { draftTools } from "./draft-tools"
import { organizingTools } from "./organizing-tools"
import { readingTools } from "./reading-tools"
import { imapSender } from "./sender"
import { sendingTools } from "./sending-tools"

export function mailTools<H extends MailAccount>(
  options: MailToolsOptions,
): BotConnectorToolDefinition<BotConnectorRun<H>>[] {
  const sender = imapSender<H>()
  return [
    ...readingTools<H>(options),
    ...organizingTools<H>(options),
    ...draftTools<H>(options, sender),
    ...sendingTools<H>(options, sender),
  ]
}
