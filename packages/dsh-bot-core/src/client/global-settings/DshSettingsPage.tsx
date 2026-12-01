import { useState } from "react"
import type { SettingsSectionOwnerProps } from "../dsh/settings"
import type { FeedbackOperations, FeedbackState } from "../feedback/model"
import { useObservable } from "../hooks"
import type { Observable } from "../observable"
import { failureText } from "../settings/failure-text"
import type { Translate } from "../types"
import { Button } from "../ui/Button"
import { Group } from "../ui/Group"
import { Row } from "../ui/Row"
import { Switch } from "../ui/Switch"

export type FeedbackFeatureFeed = Observable<FeedbackState> &
  Pick<FeedbackOperations, "setFeatureEnabled">

export interface DshSettingsPageFace {
  openGlobalSettings(): void
  readonly feedback: FeedbackFeatureFeed
}

export function leaveForGlobalSettings(
  owner: SettingsSectionOwnerProps,
  face: Pick<DshSettingsPageFace, "openGlobalSettings">,
): void {
  owner.close()
  face.openGlobalSettings()
}

export interface FeedbackFeatureChange {
  readonly t: Translate
  readonly feedback: Pick<FeedbackOperations, "setFeatureEnabled">
  fail(message: string | null): void
}

export async function changeFeedbackFeature(
  change: FeedbackFeatureChange,
  enabled: boolean,
): Promise<void> {
  change.fail(null)
  try {
    await change.feedback.setFeatureEnabled(enabled)
  } catch (cause) {
    change.fail(failureText(change.t, cause))
  }
}

export interface FeedbackFeatureRowProps {
  readonly t: Translate
  readonly state: FeedbackState
  readonly failure: string | null
  onChange(enabled: boolean): void
}

export function FeedbackFeatureRow({ t, state, failure, onChange }: FeedbackFeatureRowProps) {
  const problem =
    failure ??
    (state.status === "failed"
      ? t("feedback.unavailable", { message: state.failure.message })
      : null)
  const label = t("dshSettings.feedback")
  const toggle = (
    <Switch
      checked={state.status === "ready" && state.view.enabled}
      label={label}
      disabled={state.status !== "ready"}
      onChange={onChange}
      marks={{ "data-dshb-dsh-settings-feedback": "" }}
    />
  )
  return problem === null ? (
    <Row label={label} trailing={toggle} />
  ) : (
    <Row label={label} meta={problem} metaTone="danger" trailing={toggle} />
  )
}

export function DshSettingsPage(
  props: SettingsSectionOwnerProps & DshSettingsPageFace & { readonly t: Translate },
) {
  const { t, feedback } = props
  const state = useObservable(feedback)
  const [failure, setFailure] = useState<string | null>(null)
  return (
    <div className="dshb-dsh-settings" data-dshb-dsh-settings="">
      <Group>
        <Row
          label={t("section.globalSettings")}
          trailing={
            <Button
              variant="row"
              onClick={() => leaveForGlobalSettings(props, props)}
              marks={{ "data-dshb-dsh-settings-open": "" }}
            >
              {t("dshSettings.open")}
            </Button>
          }
        />
        <FeedbackFeatureRow
          t={t}
          state={state}
          failure={failure}
          onChange={(enabled) =>
            void changeFeedbackFeature({ t, feedback, fail: setFailure }, enabled)
          }
        />
      </Group>
    </div>
  )
}
