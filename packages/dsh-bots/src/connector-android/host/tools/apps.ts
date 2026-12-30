import { posix } from "node:path"
import { type AndroidToolDefinition, type AndroidToolDeps, androidTool } from "./define"

function apkPath(workspace: string, path: string): string {
  const resolved = posix.resolve(workspace, path)
  if (!resolved.startsWith(`${workspace}/`) || !resolved.endsWith(".apk")) {
    throw new Error(`path must name an .apk file inside ${workspace}`)
  }
  return resolved
}

export function appTools(deps: AndroidToolDeps): AndroidToolDefinition[] {
  return [
    androidTool(
      {
        name: "launch",
        description:
          "Open an installed Android app by its package name, like com.android.settings or com.android.vending (Google Play). Answers the app in front afterwards.",
        parameters: { package: { type: "string", required: true } },
        title: "Open an app on the bot's Android?",
        async run(args, run) {
          const { component, foreground } = await run.attachment.device.launch(
            args.package,
            run.signal,
          )
          return { data: { component, foreground } }
        },
      },
      deps,
    ),
    androidTool(
      {
        name: "install",
        description:
          "Install or update an Android app from one .apk file in your workspace; an update keeps the app's data. Not for split APKs (.apks, .xapk).",
        parameters: {
          path: {
            type: "string",
            required: true,
            description: "The .apk file, absolute or relative to your workspace.",
          },
        },
        title: "Install an app on the bot's Android?",
        async run(args, run) {
          const { workspace } = run.capability("bot.environment")
          const path = apkPath(workspace, args.path)
          const { changed } = await run.attachment.device.install(path, run.signal)
          const names = changed.map((app) => `${app.package} (version code ${app.version_code})`)
          return {
            text:
              names.length === 0
                ? "Installed; the same version was already there."
                : `Installed ${names.join(", ")}.`,
            data: { changed },
          }
        },
      },
      deps,
    ),
  ]
}
