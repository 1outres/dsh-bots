import type { Context } from "@deepseek-ai/cordis"
import { SshFileSystem } from "@deepseek-ai/dsh-fs-ssh"
import type { SandboxMode } from "@deepseek-ai/dsh-sandbox"
import type { ProgramImageCopies } from "../host/program-images"

const SshFileSystemBase: new (
  ctx: Context,
) => Omit<SshFileSystem, "sandboxMode" | "processPathFromHostPath"> & {
  get sandboxMode(): SandboxMode | undefined
  processPathFromHostPath(hostPath: string): string | undefined
} = SshFileSystem

export default class BotVmFileSystem extends SshFileSystemBase {
  static inject = SshFileSystem.inject
  private programImages: Pick<ProgramImageCopies, "lookup"> | undefined

  override get sandboxMode(): undefined {
    return undefined
  }

  setProgramImages(images: Pick<ProgramImageCopies, "lookup"> | undefined): void {
    this.programImages = images
  }

  override processPathFromHostPath(hostPath: string): string | undefined {
    return this.programImages?.lookup(hostPath)
  }
}
