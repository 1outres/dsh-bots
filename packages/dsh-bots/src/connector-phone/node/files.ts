import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

export async function withTemporaryApk<T>(
  data: Uint8Array,
  use: (path: string) => Promise<T>,
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), "dsh-phone-apk-"))
  try {
    const path = join(directory, "app.apk")
    await writeFile(path, data, { mode: 0o600 })
    return await use(path)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
