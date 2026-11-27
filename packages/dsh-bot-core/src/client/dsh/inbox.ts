export interface SessionIdsSource {
  getSnapshot(): ReadonlySet<string>
  subscribe(listener: () => void): () => void
}

export interface InboxVisibilityFace {
  hide(source: SessionIdsSource): () => void
}
