import type { BotVaultAccess } from "./vault-contract"

export interface BotEnvironmentCommand {
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  readonly stdin?: Uint8Array
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  readonly signal?: AbortSignal
}

export interface BotEnvironmentCommandResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly stdout: Uint8Array
  readonly stdoutTruncated: boolean
  readonly stderr: string
}

export interface BotEnvironmentSpawn {
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  readonly signal: AbortSignal
}

export interface BotEnvironmentProcess {
  readonly stdin: {
    write(data: Uint8Array): Promise<void>
    end(): Promise<void>
  }
  readonly stdout: AsyncIterable<Uint8Array>
  stderr(): string
  readonly done: Promise<{ readonly exitCode: number | null; readonly signal: string | null }>
  terminate(): void
}

export interface BotEnvironment {
  readonly workspace: string
  readFile(
    path: string,
    options: { readonly maxBytes: number; readonly signal?: AbortSignal },
  ): Promise<Uint8Array>
  writeFile(
    path: string,
    data: Uint8Array,
    options?: { readonly mode?: number; readonly signal?: AbortSignal },
  ): Promise<void>
  exec(command: BotEnvironmentCommand): Promise<BotEnvironmentCommandResult>
  spawn(process: BotEnvironmentSpawn): Promise<BotEnvironmentProcess>
}

export interface BotIdentity {
  readonly id: string
  readonly name: string
  readonly language?: string
  readonly timezone: string
}

export type { BotVaultAccess }

declare module "@loutres/dsh-connectors/contract" {
  interface Capabilities {
    "bot.environment": BotEnvironment
    "bot.vault": BotVaultAccess
    "bot.identity": BotIdentity
  }
}
