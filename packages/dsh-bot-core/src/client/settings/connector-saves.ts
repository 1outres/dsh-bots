import { useMemo, useRef, useState } from "react"
import type { BotConnectorView } from "../../shared/connectors"
import { type ConnectorEdit, connectorChange } from "../connector-form"
import type { ConnectorShown } from "../connector-shown"
import type { ConnectorsFeed } from "../connectors-hub"
import { createSerialSaves } from "../serial-saves"
import type { Translate } from "../types"
import { type CommitResult, commitWith } from "../ui/commit"
import { failureText } from "./failure-text"

export interface ConnectorSaves<Edit> {
  save(edit: Edit): Promise<CommitResult>
  readonly error: string | null
  pick(edit: Edit): void
}

export function useConnectorSaves<View extends ConnectorShown, Edit>(options: {
  readonly t: Translate
  readonly view: View
  apply(stored: View, edit: Edit): Promise<View>
}): ConnectorSaves<Edit> {
  const { t, view } = options
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(options)
  latest.current = options
  const connectorId = view.connector.id
  const saves = useMemo(
    () =>
      createSerialSaves<View, Edit>({
        current: () => latest.current.view,
        apply: (stored, edit) => latest.current.apply(stored, edit),
      }),
    [connectorId],
  )
  const save = async (edit: Edit): Promise<CommitResult> => {
    return commitWith(
      () => saves.save(edit),
      (cause) => failureText(t, cause),
    )
  }
  return {
    save,
    error,
    pick(edit) {
      setError(null)
      void save(edit).then((result) => setError(result.ok ? null : result.message))
    },
  }
}

export function useBotConnectorSaves(
  t: Translate,
  view: BotConnectorView,
  feed: Pick<ConnectorsFeed, "configure">,
): ConnectorSaves<ConnectorEdit> {
  return useConnectorSaves<BotConnectorView, ConnectorEdit>({
    t,
    view,
    apply: (stored, edit) => feed.configure(stored.connector.id, connectorChange(stored, edit)),
  })
}
