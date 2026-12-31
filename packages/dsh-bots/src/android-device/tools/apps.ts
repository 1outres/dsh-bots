import { posix } from "node:path"
import { type DeviceTool, type DeviceToolDeps, deviceTool } from "./define"

export function apkPath(workspace: string, path: string): string {
  const resolved = posix.resolve(workspace, path)
  if (!resolved.startsWith(`${workspace}/`) || !resolved.endsWith(".apk")) {
    throw new Error(`path must name an .apk file inside ${workspace}`)
  }
  return resolved
}

export function appTools(deps: DeviceToolDeps): DeviceTool[] {
  const { wording } = deps
  return [
    deviceTool(
      {
        name: "launch",
        kind: "operate",
        description:
          "Open an installed Android app by its package name, like com.android.settings or com.android.vending (Google Play). Answers the app in front afterwards.",
        parameters: { package: { type: "string", required: true } },
        title: `Open an app on ${wording.owned}?`,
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
    deviceTool(
      {
        name: "install",
        kind: "operate",
        description:
          "Install or update an Android app from one .apk file in your workspace; an update keeps the app's data. Not for split APKs (.apks, .xapk).",
        parameters: {
          path: {
            type: "string",
            required: true,
            description: "The .apk file, absolute or relative to your workspace.",
          },
        },
        title: `Install an app on ${wording.owned}?`,
        async run(args, run) {
          const { changed } = await deps.installApk(run, args.path)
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
