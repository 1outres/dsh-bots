import type { BotManagedSession } from "../../shared/managed-sessions"
import type { NoticeOptions, NoticeOutbox, PeerNoticeOrigin } from "../notices/outbox"
import { type SessionNoticeEvent, sessionNotice } from "./notice"

export interface ManagedTellerDeps {
  readonly outbox: Pick<NoticeOutbox, "enqueue" | "enqueueIf">
  managed(sessionId: string): BotManagedSession | undefined
}

export interface ManagedTeller {
  tell(
    session: BotManagedSession,
    event: SessionNoticeEvent,
    origin?: PeerNoticeOrigin,
  ): Promise<void>
}

export function createManagedTeller(deps: ManagedTellerDeps): ManagedTeller {
  const sending = (
    session: BotManagedSession,
    event: SessionNoticeEvent,
    origin: PeerNoticeOrigin | undefined,
  ) => {
    const topic = origin === undefined ? "session" : "peer-session"
    const options: NoticeOptions = {
      ...(origin === undefined ? {} : { origin }),
      managedSession: session.sessionId,
    }
    const notice = sessionNotice(session, event)
    return event.kind === "released"
      ? deps.outbox.enqueue(session.botId, topic, notice, options)
      : deps.outbox.enqueueIf(
          () => deps.managed(session.sessionId) !== undefined,
          session.botId,
          topic,
          notice,
          options,
        )
  }
  return {
    tell: (session, event, origin) => sending(session, event, origin).then(() => undefined),
  }
}
