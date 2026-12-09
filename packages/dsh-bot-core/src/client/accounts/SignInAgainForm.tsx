import { useState } from "react"
import type { ConnectionProviderView } from "../../shared/connections"
import type { Translate } from "../types"
import { toggledService } from "./add-account"
import { ConnectActions, ServiceRows } from "./service-form"
import type { OAuthSignInRequest } from "./sign-in"
import {
  initialSelection,
  type ServiceChoice,
  signInAgainBlocked,
  signInAgainRequestOf,
} from "./sign-in-again"

export function SignInAgainForm(props: {
  readonly t: Translate
  readonly provider: ConnectionProviderView
  readonly connectionId: string
  readonly choices: readonly ServiceChoice[]
  readonly busy: boolean
  onCancel(): void
  onStart(request: OAuthSignInRequest): void
}) {
  const { t, provider, choices, busy } = props
  const [selected, setSelected] = useState<readonly string[]>(() => initialSelection(choices))
  return (
    <>
      <ServiceRows
        t={t}
        services={choices}
        selected={selected}
        busy={busy}
        onToggle={(connectorId, granted) =>
          setSelected(toggledService(selected, connectorId, granted))
        }
      />
      <ConnectActions
        t={t}
        label={t("connections.connect.start", { provider: provider.name })}
        busy={busy}
        blocked={signInAgainBlocked(choices, selected)}
        onCancel={props.onCancel}
        onStart={() => props.onStart(signInAgainRequestOf(choices, selected, props.connectionId))}
      />
    </>
  )
}
