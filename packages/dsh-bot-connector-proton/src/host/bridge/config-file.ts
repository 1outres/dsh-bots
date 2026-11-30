import { watch } from "node:fs"
import { readFile, rm } from "node:fs/promises"
import { basename, dirname } from "node:path"
import type { ServerConfigFile } from "./supervisor"

const missing = (error: unknown) => (error as { code?: unknown } | null)?.code === "ENOENT"

export const serverConfigFile: ServerConfigFile = {
  async read(path) {
    try {
      return await readFile(path, "utf8")
    } catch (error) {
      if (missing(error)) return undefined
      throw error
    }
  },
  remove: (path) => rm(path, { force: true }),
  watch(path, listener) {
    const name = basename(path)
    const watcher = watch(dirname(path), (_event, file) => {
      if (file === null || file === name) listener()
    })
    return () => watcher.close()
  },
}
