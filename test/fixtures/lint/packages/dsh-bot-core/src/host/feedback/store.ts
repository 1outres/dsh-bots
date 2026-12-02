declare const deps: {
  feedbackReports: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
  feedbackSettings: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
  feedbackFeature: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
  feedbackWorkspaces: {
    put(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<unknown>
  }
}

export async function store(id: string, value: unknown) {
  await deps.feedbackReports.put(id, value)
  await deps.feedbackReports.delete(id)
  await deps.feedbackSettings.put(id, value)
  await deps.feedbackSettings.delete(id)
  await deps.feedbackFeature.put(id, value)
  await deps.feedbackFeature.delete(id)
  await deps.feedbackWorkspaces.put(id, value)
  await deps.feedbackWorkspaces.delete(id)
}
