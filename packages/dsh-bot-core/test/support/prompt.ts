import type { Context } from "@deepseek-ai/cordis"
import { PersistedSessionDataService } from "@deepseek-ai/dsh-session-data-persisted"
import { SessionProjectionRegistry } from "@deepseek-ai/dsh-session-projection"
import { SystemPrompt } from "@deepseek-ai/dsh-system-prompt"

export async function mountSystemPrompt(root: Context, config: object = {}): Promise<void> {
  await root.plugin(PersistedSessionDataService)
  await root.plugin(SessionProjectionRegistry)
  await root.plugin(SystemPrompt, config)
}
