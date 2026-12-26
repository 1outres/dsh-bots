import { SshSubprocessRuntime } from "@deepseek-ai/dsh-subprocess-ssh"

export default class BotVmSubprocess extends SshSubprocessRuntime {
  static override inject = SshSubprocessRuntime.inject
}
