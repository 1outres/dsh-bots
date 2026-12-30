import * as android from "../../connector-android/client"
import * as desktop from "../../connector-desktop/client"
import * as phone from "../../connector-phone/client"

type ClientContext = Parameters<typeof android.apply>[0] &
  Parameters<typeof desktop.apply>[0] &
  Parameters<typeof phone.apply>[0]

const ROW_CLIENTS = [android, desktop, phone] as const

export const inject = [...new Set(ROW_CLIENTS.flatMap((client) => client.inject))]

export function apply(ctx: ClientContext): void {
  for (const client of ROW_CLIENTS) client.apply(ctx)
}
