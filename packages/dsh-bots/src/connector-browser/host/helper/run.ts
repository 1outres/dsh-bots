import type { SecretBytes, VaultKit } from "@loutres/dsh-bot-core"
import type { BotEnvironment, BotEnvironmentProcess } from "@loutres/dsh-bot-core/capabilities"
import { HelperProtocolError } from "./protocol"

const MAX_LINE_BYTES = 4096
const NEWLINE = 0x0a

export class HelperEndedError extends Error {
  constructor() {
    super("the browser's helper ended without an answer")
    this.name = "HelperEndedError"
  }
}

export interface HelperRun {
  next(): Promise<unknown>
  send(message: object): Promise<void>
  end(): Promise<void>
  terminate(): void
  readonly done: Promise<unknown>
}

export interface SecretHelperRun extends HelperRun {
  sendSecret(header: (length: number) => object, secret: SecretBytes): Promise<void>
}

async function* lines(stdout: AsyncIterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  let buffer = new Uint8Array(0)
  for await (const chunk of stdout) {
    const joined = new Uint8Array(buffer.byteLength + chunk.byteLength)
    joined.set(buffer)
    joined.set(chunk, buffer.byteLength)
    buffer = joined
    let index = buffer.indexOf(NEWLINE)
    while (index >= 0) {
      yield buffer.slice(0, index)
      buffer = buffer.slice(index + 1)
      index = buffer.indexOf(NEWLINE)
    }
    if (buffer.byteLength > MAX_LINE_BYTES) {
      throw new HelperProtocolError(`a line longer than ${MAX_LINE_BYTES} bytes`)
    }
  }
}

export function helperRun(process: BotEnvironmentProcess): HelperRun {
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const reader = lines(process.stdout)
  return {
    done: process.done,
    async next() {
      const line = await reader.next()
      if (line.done === true) throw new HelperEndedError()
      try {
        return JSON.parse(decoder.decode(line.value))
      } catch {
        throw new HelperProtocolError("a line that is not JSON")
      }
    },
    send: (message) => process.stdin.write(encoder.encode(`${JSON.stringify(message)}\n`)),
    end: () => process.stdin.end(),
    terminate: () => process.terminate(),
  }
}

export function secretHelperRun(process: BotEnvironmentProcess, kit: VaultKit): SecretHelperRun {
  const run = helperRun(process)
  const encoder = new TextEncoder()
  return {
    ...run,
    async sendSecret(header, secret) {
      const line = encoder.encode(`${JSON.stringify(header(secret.length))}\n`)
      await secret.use(async (bytes) => {
        const frame = kit.concat([line, bytes])
        try {
          await process.stdin.write(frame)
        } finally {
          kit.wipe(frame)
        }
      })
    },
  }
}

export async function startHelper(
  environment: BotEnvironment,
  script: string,
  signal: AbortSignal,
): Promise<HelperRun> {
  return helperRun(await environment.spawn({ argv: ["node", script], signal }))
}

export async function startSecretHelper(
  environment: BotEnvironment,
  script: string,
  signal: AbortSignal,
  kit: VaultKit,
): Promise<SecretHelperRun> {
  return secretHelperRun(await environment.spawn({ argv: ["node", script], signal }), kit)
}
