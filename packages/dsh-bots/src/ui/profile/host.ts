import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Context } from "@deepseek-ai/cordis"
import type { ProfileContext } from "@deepseek-ai/dsh-app-boot"
import type { LegacyRow } from "./legacy-rows"
import type { PatchWriter, RowEditor } from "./upgrade"

const BIN_NAME = "dsh"

interface LoaderEntry {
  readonly id: string
  readonly options: { readonly name: string }
}

export interface ConfigEditorLike {
  entries(): LoaderEntry[]
  editRow(
    entry: LoaderEntry,
    change: (current: Record<string, unknown>) => Record<string, unknown>,
  ): Promise<void>
}

export interface HmrLike {
  runExclusive(run: () => Promise<void>): Promise<void>
}

export async function readText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}

export async function profilePatchWriter(
  root: Context,
  profile: ProfileContext,
  hmr: HmrLike | undefined,
): Promise<PatchWriter> {
  const [boot, atomic] = await Promise.all([
    import("@deepseek-ai/dsh-app-boot"),
    import("@deepseek-ai/dsh-atomic-write"),
  ])
  const homePatch = join(profile.home, boot.PROFILE_PATCH_FILENAME)
  return {
    patchPath: profile.patchPath,
    read: readText,
    write: (path, text) => atomic.writeFileAtomic(path, text, { mode: 0o600 }),
    async exclusive(run) {
      const locked = () =>
        atomic.withFileLock(join(profile.dir, "package.json"), () =>
          atomic.withFileLock(homePatch, run),
        )
      await (hmr === undefined ? locked() : hmr.runExclusive(locked))
    },
    async reconcile() {
      await boot.reconcileProfilePatches(
        root[Context.root],
        boot.readProfilePatches(BIN_NAME, profile),
        BIN_NAME,
      )
    },
  }
}

export function configRowEditor(editor: ConfigEditorLike): RowEditor {
  return {
    async copy(row: LegacyRow) {
      const config = row.config
      if (config === undefined) return false
      const entry = editor
        .entries()
        .find((found) => found.id === row.id && found.options.name === row.to)
      if (entry === undefined) return false
      await editor.editRow(entry, (current) => ({ ...current, ...config }))
      return true
    },
  }
}
