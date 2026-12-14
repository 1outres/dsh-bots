export const BOT_VM_SERVICE = "botVm"

export interface BotVmFaults {
  fault(botId: string, reason: string): void
}
