import NodePtcRuntime from "@deepseek-ai/dsh-ptc-runtime-node"

export default class BotVmPtcRuntime extends NodePtcRuntime {
  static override inject = NodePtcRuntime.inject
  static override Config = NodePtcRuntime.Config

  override get sandboxMode(): undefined {
    return undefined
  }
}
