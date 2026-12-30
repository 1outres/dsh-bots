import { type ConnectorStream, connectorStream } from "@loutres/dsh-connectors/contract"
import type { DeviceSession } from "../session"
import { SCREEN_STREAM } from "./protocol"

export function screenStream(): ConnectorStream<DeviceSession> {
  return connectorStream<never, DeviceSession>({
    name: SCREEN_STREAM,
    parse() {
      throw new Error("the screen can only be watched")
    },
    open: ({ attachment, signal }) => attachment.screen.watch(signal),
  })
}
