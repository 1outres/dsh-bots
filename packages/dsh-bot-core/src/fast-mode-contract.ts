export interface BotFastModeBackend {
  readonly provider: string
  supports(model: string): Promise<boolean>
  enabled(sessionId: string): boolean
  setEnabled(sessionId: string, enabled: boolean): Promise<void>
}
