export interface SessionIdsSource {
  getSnapshot(): ReadonlySet<string>
  subscribe(listener: () => void): () => void
}

export interface InboxVisibilityFace {
  hide(source: SessionIdsSource): () => void
}

export interface InboxGroup {
  readonly id: string
  readonly label: string
  readonly sessionIds: readonly string[]
}

export interface InboxGroupsSource {
  getSnapshot(): readonly InboxGroup[]
  subscribe(listener: () => void): () => void
}

export interface InboxGroupsFace {
  group(source: InboxGroupsSource): () => void
}
