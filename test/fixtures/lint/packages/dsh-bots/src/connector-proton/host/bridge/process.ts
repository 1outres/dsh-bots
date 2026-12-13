import { spawn } from "node:child_process"

export const start = (program: string, args: readonly string[], env: Record<string, string>) =>
  spawn(program, [...args], { env, shell: false })
