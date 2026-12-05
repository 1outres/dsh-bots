export function registerWorkspaceConnectorTools(tools: {
  register(definition: object): () => void
}) {
  return tools.register({ name: "wiki_search" })
}
