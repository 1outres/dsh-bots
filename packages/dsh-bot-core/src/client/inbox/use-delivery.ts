import { useCallback, useEffect, useState } from "react"
import type { ConnectorEventDelivery } from "../../shared/inbox"
import type { InboxClient } from "./client"

export type DeliveryLoad =
  | { readonly kind: "loading" }
  | { readonly kind: "hidden" }
  | { readonly kind: "ready"; readonly delivery: ConnectorEventDelivery }
  | { readonly kind: "failed"; readonly message: string }

export interface DeliveryState {
  readonly load: DeliveryLoad
  readonly busy: boolean
  readonly error: string | null
  choose(delivery: ConnectorEventDelivery): Promise<void>
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function useDelivery(
  inbox: InboxClient,
  botId: string | undefined,
  entryId: string | undefined,
): DeliveryState {
  const [load, setLoad] = useState<DeliveryLoad>({ kind: "loading" })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (botId === undefined || entryId === undefined) {
      setLoad({ kind: "hidden" })
      return
    }
    let cancelled = false
    inbox.delivery(botId, entryId).then(
      (delivery) => {
        if (!cancelled) {
          setLoad(delivery === undefined ? { kind: "hidden" } : { kind: "ready", delivery })
        }
      },
      (cause: unknown) => {
        if (!cancelled) setLoad({ kind: "failed", message: messageOf(cause) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [botId, entryId, inbox])
  const choose = useCallback(
    async (delivery: ConnectorEventDelivery) => {
      if (botId === undefined || entryId === undefined) return
      setBusy(true)
      setError(null)
      try {
        const next = await inbox.setDelivery(botId, entryId, delivery)
        if (next !== undefined) setLoad({ kind: "ready", delivery: next })
      } catch (cause) {
        setError(messageOf(cause))
      } finally {
        setBusy(false)
      }
    },
    [botId, entryId, inbox],
  )
  return { load, busy, error, choose }
}
