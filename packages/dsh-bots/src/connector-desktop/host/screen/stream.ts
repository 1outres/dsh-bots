import type {
  ConnectorStream,
  ConnectorStreamDefinition,
  ConnectorStreamRun,
} from "@loutres/dsh-connectors/contract"
import { readVmUser } from "../../../vm-agent"
import { resolutionOf } from "../../shared/resolution"
import { parseScreenUp, SCREEN_STREAM, type ScreenUp } from "../../shared/screen"
import type { DesktopControl } from "../control"
import { botContextOf } from "../run"
import type { DesktopSession } from "../session"
import { vncSocket } from "../vm/layout"
import { relay } from "./relay"

export function screenStream(control: DesktopControl): ConnectorStream<DesktopSession> {
  const stream: ConnectorStreamDefinition<ScreenUp, DesktopSession> = {
    name: SCREEN_STREAM,
    parse: parseScreenUp,
    async *open(run: ConnectorStreamRun<ScreenUp, DesktopSession>) {
      const context = botContextOf(run)
      const resolution = resolutionOf(context.settings)
      yield { type: "size", ...resolution }
      const user = await readVmUser(context.environment, run.signal)
      const pipe = await context.environment.spawn({
        argv: ["socat", "-b65536", "-", `UNIX-CONNECT:${vncSocket(user)}`],
        signal: run.signal,
      })
      yield* relay({
        botId: context.subject.id,
        viewer: Symbol(context.subject.id),
        control,
        pipe,
        uplink: run.uplink,
        signal: run.signal,
      })
    },
  }
  return stream
}
