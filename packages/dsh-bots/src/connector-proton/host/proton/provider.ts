import type { BotManagedConnectionProvider, ManagedReadinessSource } from "@loutres/dsh-bot-core"
import type { MailAccount } from "../../../mail/entries/imap"
import { PROTON_NAME, PROTON_PROVIDER } from "../../shared/proton"
import type { ProtonState } from "./state"

export const PROTON_GUIDE =
  "https://github.com/1outres/dsh-bots/blob/main/packages/dsh-bots/rows/connector-proton/README.md"

export function protonProvider(
  readiness: ManagedReadinessSource,
  state: ProtonState,
): BotManagedConnectionProvider<MailAccount> {
  return {
    kind: "managed",
    id: PROTON_PROVIDER,
    name: PROTON_NAME,
    guide: PROTON_GUIDE,
    readiness,
    signIn: state.signIn,
    accounts: state.accounts,
    open: (account, signal) => state.open(account, signal),
    remove: (account, signal) => state.remove(account, signal),
  }
}
