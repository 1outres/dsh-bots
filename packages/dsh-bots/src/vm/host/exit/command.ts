import type { ByteChannel, IncusClient } from "../backend/incus/client"
import type { RunInGateway } from "./contract"

const MAX_OUTPUT_BYTES = 1 << 20

async function textOf(channel: ByteChannel): Promise<string> {
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ""
  for await (const chunk of channel) {
    bytes += chunk.byteLength
    if (bytes > MAX_OUTPUT_BYTES) throw new Error("the command gave too much output")
    text += decoder.decode(chunk, { stream: true })
  }
  return text + decoder.decode()
}

export function commandRunner(incus: Pick<IncusClient, "exec">, instance: string): RunInGateway {
  return async (argv, stdin, signal) => {
    const session = await incus.exec(
      instance,
      { command: argv, user: 0, group: 0, environment: {} },
      signal,
    )
    const cancel = () => session.destroy()
    signal.addEventListener("abort", cancel, { once: true })
    try {
      const send = async () => {
        await session.stdin.write(stdin)
        await session.stdin.end()
      }
      const [stdout, stderr] = await Promise.all([
        textOf(session.stdout),
        textOf(session.stderr),
        send(),
      ])
      return { code: await session.exitCode(signal), stdout, stderr }
    } finally {
      signal.removeEventListener("abort", cancel)
      session.destroy()
    }
  }
}
