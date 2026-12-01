import type { FeedbackStore } from "./store"

export const feedbackActive = (
  store: Pick<FeedbackStore, "featureEnabled" | "enabled">,
  botId: string,
): boolean => store.featureEnabled() && store.enabled(botId)
