import { RemoteError } from "@deepseek-ai/dsh-typert-protocol"
import type { ToolExecutionErrorDetails } from "../../shared/bots"
import { PresetConfigurationError } from "./configure"

declare module "@deepseek-ai/dsh-typert-protocol" {
  interface RemoteErrorDetailsMap extends ToolExecutionErrorDetails {}
}

export function remoteToolExecutionError(error: unknown): unknown {
  if (!(error instanceof PresetConfigurationError)) return error
  switch (error.reason) {
    case "not-found":
      return new RemoteError("bot-tool-execution/not-found", error.message, {})
    case "refused":
      return new RemoteError("bot-tool-execution/refused", error.message, {})
    case "invalid":
      return new RemoteError("gateway/bad-request", error.message, {})
  }
}
