export function registerFeedbackDesk(tools: { register(definition: object): () => void }) {
  return tools.register({ name: "bot_feedback" })
}
