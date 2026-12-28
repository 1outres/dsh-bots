import type { TargetRef } from "@loutres/dsh-connectors/contract"
import { createElement } from "react"

export const PLATFORM_CLIENT = {
  ConnectorTargetPage: ({ target }: { readonly target: TargetRef }) =>
    createElement("div", { "data-platform-target-page": `${target.kind}/${target.id}` }),
  ConnectorAccountsPage: () => createElement("div", { "data-platform-accounts-page": "" }),
}
