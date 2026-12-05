import { useCallback, useEffect, useMemo, useState } from "react"
import type { ConnectionSignInStart } from "../../connection-sign-in-contract"
import type {
  BotConnectionsSnapshot,
  ConnectionAttemptDetail,
  ConnectionAttemptView,
  ConnectionBeginRequest,
  ConnectionProviderView,
} from "../../shared/connections"
import { type ConnectorSubject, sameSubject, subjectId } from "../../shared/connectors"
import type { ConnectionsFeed } from "../connections-model"
import { attemptOf } from "../connections-view"
import { isLive } from "./attempt-state"

export interface ManagedSignIn {
  readonly attempt: ConnectionAttemptView | undefined
  readonly detail: ConnectionAttemptDetail | undefined
  readonly problem: string | undefined
  begin(request: ConnectionSignInStart): Promise<void>
  submit(stepId: string, values: Readonly<Record<string, string>>): Promise<void>
  cancel(): Promise<void>
}

export function beginRequestOf(
  request: ConnectionSignInStart,
  provider: string,
  subject: ConnectorSubject | undefined,
): ConnectionBeginRequest {
  const label = request.label === undefined ? {} : { label: request.label }
  const owner = subject === undefined ? {} : { subject }
  return "connectionId" in request
    ? { provider, connectionId: request.connectionId, ...label, ...owner }
    : { provider, services: [...request.services], ...label, ...owner }
}

export function liveAttemptOf(
  snapshot: BotConnectionsSnapshot,
  provider: string,
  subject: ConnectorSubject | undefined,
): ConnectionAttemptView | undefined {
  return snapshot.attempts.find(
    (attempt) =>
      attempt.provider === provider &&
      isLive(attempt) &&
      (subject === undefined ||
        (attempt.subject !== undefined && sameSubject(attempt.subject, subject))),
  )
}

export function useManagedSignIn(options: {
  readonly provider: ConnectionProviderView
  readonly connections: Pick<ConnectionsFeed, "begin" | "submit" | "cancel" | "watchAttempt">
  readonly snapshot: BotConnectionsSnapshot
  readonly subject?: ConnectorSubject
}): ManagedSignIn {
  const { provider, connections, snapshot, subject } = options
  const subjectKey = subject === undefined ? undefined : `${subject.kind}:${subjectId(subject)}`
  const chosen = useMemo(() => subject, [subjectKey])
  const [started, setStarted] = useState<string | undefined>(undefined)
  const [detail, setDetail] = useState<ConnectionAttemptDetail | undefined>(undefined)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const kept = started === undefined ? undefined : attemptOf(snapshot, started)
  const attempt = kept ?? liveAttemptOf(snapshot, provider.id, subject)
  const attemptId = attempt?.id
  useEffect(() => {
    if (started !== undefined && kept === undefined) setStarted(undefined)
  }, [started, kept])
  useEffect(() => {
    setDetail(undefined)
    setProblem(undefined)
    if (attemptId === undefined) return
    return connections.watchAttempt(attemptId, setDetail, setProblem)
  }, [attemptId, connections])
  const begin = useCallback(
    async (request: ConnectionSignInStart) => {
      const view = await connections.begin(beginRequestOf(request, provider.id, chosen))
      setStarted(view.id)
    },
    [connections, provider.id, chosen],
  )
  const submit = useCallback(
    async (stepId: string, values: Readonly<Record<string, string>>) => {
      if (attemptId === undefined) throw new Error("no sign-in is running")
      await connections.submit(attemptId, stepId, values)
    },
    [connections, attemptId],
  )
  const cancel = useCallback(async () => {
    if (attemptId === undefined) return
    await connections.cancel(attemptId)
  }, [connections, attemptId])
  return {
    attempt,
    detail: detail?.attempt.id === attemptId ? detail : undefined,
    problem: attempt === undefined ? undefined : problem,
    begin,
    submit,
    cancel,
  }
}
