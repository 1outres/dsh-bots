import type { BotPrincipal } from "../../shared/bot-principal"

export {
  BOT_PRINCIPAL_KIND,
  type BotPrincipal,
  type BotPrincipalVia,
  botPrincipal,
  botPrincipalOf,
} from "../../shared/bot-principal"

declare module "@deepseek-ai/dsh-typert-protocol" {
  interface PrincipalMap {
    "dsh-bot": BotPrincipal
  }
}
