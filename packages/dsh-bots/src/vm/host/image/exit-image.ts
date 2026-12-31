import type { ExitImageState } from "@loutres/dsh-bot-core"
import type { ImageBackend } from "../backend/contract"
import type { ExitImage } from "../exit/manager"
import type { ImageGate } from "./manager"

export interface ExitImageDeps {
  images(): Promise<ImageBackend>
  readonly alias: string
  readonly managed: boolean
  readonly misconfigured: boolean
  readonly gate: ImageGate
}

export function createExitImage({
  images,
  alias,
  managed,
  misconfigured,
  gate,
}: ExitImageDeps): ExitImage {
  return {
    async state(signal): Promise<ExitImageState> {
      if (misconfigured) return "misconfigured"
      if ((await (await images()).target(alias, signal)) !== undefined) return "ready"
      return managed ? "downloadable" : "missing"
    },
    ready: (signal) => gate.ready(signal, () => {}),
  }
}
