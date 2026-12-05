import { useState } from "react"
import type {
  BotConnectionsSnapshot,
  ConnectionAttemptView,
  ConnectionProviderView,
} from "../../shared/connections"
import type { ConnectorSubject } from "../../shared/connectors"
import type { ConnectionsFeed } from "../connections-model"
import { attemptOf, openSignIn } from "../connections-view"

export interface OAuthSignInRequest {
  readonly services: readonly string[]
  readonly label?: string
  readonly connectionId?: string
}

export interface SignIn {
  readonly attempt: ConnectionAttemptView | undefined
  readonly link: string | undefined
  readonly starting: boolean
  start(request: OAuthSignInRequest): Promise<void>
}

export function useSignIn(options: {
  readonly provider: ConnectionProviderView
  readonly connections: Pick<ConnectionsFeed, "authorize">
  readonly snapshot: BotConnectionsSnapshot
  readonly subject?: ConnectorSubject
}): SignIn {
  const { provider, connections, snapshot, subject } = options
  const [attemptId, setAttemptId] = useState<string | undefined>(undefined)
  const [link, setLink] = useState<string | undefined>(undefined)
  const [starting, setStarting] = useState(false)
  return {
    attempt: attemptOf(snapshot, attemptId),
    link,
    starting,
    async start(request) {
      setStarting(true)
      setLink(undefined)
      try {
        const opened = await openSignIn(() =>
          connections.authorize({
            provider: provider.id,
            origin: window.location.origin,
            ...(subject === undefined ? {} : { subject }),
            ...request,
          }),
        )
        setAttemptId(opened.attemptId)
        if (!opened.opened) setLink(opened.url)
      } finally {
        setStarting(false)
      }
    },
  }
}
