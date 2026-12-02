import type { FeedbackStatus } from "../../shared/feedback"
import { failureText } from "../settings/failure-text"
import type { FrameConfirmation } from "../settings-frame/flow"
import type { Translate } from "../types"
import type { FeedbackOperations } from "./model"

export interface FeedbackActionDeps {
  readonly t: Translate
  readonly feedback: Pick<
    FeedbackOperations,
    "setEnabled" | "setWorkspaceEnabled" | "setStatus" | "deleteReport"
  >
  confirm(request: FrameConfirmation): Promise<boolean>
  back(): void
  fail(message: string | null): void
}

export interface FeedbackActions {
  toggle(botId: string, enabled: boolean): Promise<void>
  toggleWorkspace(workspaceId: string, enabled: boolean): Promise<void>
  changeStatus(reportId: string, status: FeedbackStatus): Promise<void>
  remove(reportId: string): Promise<void>
}

export function feedbackActions(deps: FeedbackActionDeps): FeedbackActions {
  const { t, feedback } = deps
  const attempt = async (work: () => Promise<unknown>): Promise<boolean> => {
    deps.fail(null)
    try {
      await work()
      return true
    } catch (cause) {
      deps.fail(failureText(t, cause))
      return false
    }
  }
  return {
    async toggle(botId, enabled) {
      await attempt(() => feedback.setEnabled(botId, enabled))
    },
    async toggleWorkspace(workspaceId, enabled) {
      await attempt(() => feedback.setWorkspaceEnabled(workspaceId, enabled))
    },
    async changeStatus(reportId, status) {
      await attempt(() => feedback.setStatus(reportId, status))
    },
    async remove(reportId) {
      const accepted = await deps.confirm({
        title: t("feedback.delete.title"),
        description: t("feedback.delete.description"),
        confirm: t("feedback.delete.confirm"),
        tone: "danger",
      })
      if (!accepted) return
      if (await attempt(() => feedback.deleteReport(reportId))) deps.back()
    },
  }
}
