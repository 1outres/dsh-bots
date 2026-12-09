import { spawn } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { request } from "node:https"

declare const bytes: Uint8Array
declare const pattern: RegExp
declare const secret: { use(work: (bytes: Uint8Array) => unknown): unknown }

export function misuse(): unknown {
  spawn("bw", ["sync"])
  void writeFile("/tmp/vault", bytes)
  const home = process.env.HOME
  new TextDecoder().decode(bytes)
  bytes.toString()
  String.fromCharCode(...bytes)
  pattern.toString()
  secret.use((value) => value.toString())
  request("https://example.test")
  return home
}
