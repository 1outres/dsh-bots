import type { Context } from "@deepseek-ai/cordis"
import type { ProfileContext } from "@deepseek-ai/dsh-app-boot"
import {
  type ConfigEditorLike,
  configRowEditor,
  type HmrLike,
  profilePatchWriter,
  readText,
} from "./profile/host"
import { upgradeLegacyRows } from "./profile/upgrade"

export const name = "bot-ui"

function serviceOf<T>(ctx: Context, service: string): T {
  const found = ctx.get(service) as T | undefined
  if (found === undefined) throw new Error(`the "${service}" service is not available; inject it`)
  return found
}

const hmrOf = (ctx: Context) => ctx.get("hmr") as HmrLike | undefined

export function apply(ctx: Context): void {
  ctx.inject(["profileContext", "configEditor"], (scope) => {
    const profile = serviceOf<ProfileContext>(scope, "profileContext")
    void upgradeLegacyRows({
      writer: () => profilePatchWriter(scope, profile, hmrOf(scope)),
      editor: configRowEditor(serviceOf<ConfigEditorLike>(scope, "configEditor")),
      read: readText,
      patchPath: profile.patchPath,
      now: Date.now,
      info: (message) => scope.logger.info(message),
      warn: (message) => scope.logger.warn(message),
    }).catch((error: unknown) =>
      scope.logger.warn(
        `dsh-bots: checking the profile for rows of an older dsh-bots failed: ${String(error)}`,
      ),
    )
  })
}
