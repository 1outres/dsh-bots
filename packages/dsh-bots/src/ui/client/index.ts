import * as desktop from "../../connector-desktop/client"
import * as proton from "../../connector-proton/client"

type ClientContext = Parameters<typeof desktop.apply>[0] & Parameters<typeof proton.apply>[0]

const ROW_CLIENTS = [desktop, proton] as const

export const inject = [...new Set(ROW_CLIENTS.flatMap((client) => client.inject))]

export function apply(ctx: ClientContext): void {
  for (const client of ROW_CLIENTS) client.apply(ctx)
}
