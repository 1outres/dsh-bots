import { spawn } from "node:child_process"
import type { BotEnvironmentProcess } from "@loutres/dsh-bot-core/capabilities"
import type { ProcessStart } from "../host/device/service"

const STDERR_TAIL = 8_000

async function* readable(stream: AsyncIterable<Uint8Array>, failed: () => boolean) {
  try {
    yield* stream
  } catch (error) {
    if (!failed()) throw error
  }
}

export function startProcess({ argv, env }: ProcessStart): BotEnvironmentProcess {
  const [program = "", ...args] = argv
  const child = spawn(program, args, { env, cwd: "/", stdio: ["pipe", "pipe", "pipe"] })
  let stderr = ""
  let over = false
  const note = (text: string) => {
    stderr = (stderr + text).slice(-STDERR_TAIL)
  }
  child.stderr.setEncoding("utf8").on("data", note)
  child.stdin.on("error", (error) => note(`${error.message}\n`))
  const done = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
    child.once("error", (error) => {
      over = true
      note(`cannot start ${program}: ${error.message}\n`)
      resolve({ exitCode: null, signal: null })
    })
    child.once("close", (exitCode, signal) => {
      over = true
      resolve({ exitCode, signal })
    })
  })
  return {
    stdin: {
      write: (data) =>
        new Promise((resolve, reject) => {
          child.stdin.write(data, (error) => {
            if (!error) return resolve()
            child.kill("SIGTERM")
            void done.then(() => reject(new Error(stderr.trim() || error.message)))
          })
        }),
      end: () => new Promise((resolve) => child.stdin.end(() => resolve())),
    },
    stdout: readable(child.stdout, () => over || child.killed),
    stderr: () => stderr,
    done,
    terminate: () => {
      child.kill("SIGTERM")
    },
  }
}
