import type { Context } from "@deepseek-ai/cordis"
import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import type { BotChannelOutput } from "../../channel-contract"
import { BotInquiriesRemoteService } from "../remote"
import { createInquiryAnswers, type InquiryAnswers, type InquiryBot } from "./answers"

export interface InquiryWiringDeps {
  readonly ctx: Context
  readonly hub: Pick<ConnectorHub, "inquiries" | "entries" | "accounts" | "catalog" | "targets">
  readonly bots: () => readonly InquiryBot[]
  readonly outlets: { publish(botId: string, output: BotChannelOutput): void }
}

export interface InquiryWiring {
  readonly answers: InquiryAnswers
}

export function createInquiryWiring(deps: InquiryWiringDeps): InquiryWiring {
  const answers = createInquiryAnswers({ hub: deps.hub, bots: deps.bots })
  new BotInquiriesRemoteService(deps.ctx, answers)
  deps.ctx.effect(() => {
    const off = answers.subscribe((botId, inquiry) =>
      deps.outlets.publish(botId, { kind: "inquiry", inquiry }),
    )
    return () => {
      off()
      answers.dispose()
    }
  }, "bot-core: connector inquiries")
  return { answers }
}
