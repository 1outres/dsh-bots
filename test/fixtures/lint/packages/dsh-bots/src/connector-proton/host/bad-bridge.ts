import { execFile, spawn as run } from "node:child_process"
import * as cp from "child_process"
import { writeFile } from "node:fs/promises"
import { env } from "node:process"
import { Metadata } from "@grpc/grpc-js"
import { readKey } from "openpgp"

declare const bytes: Uint8Array
declare const handle: { write(data: Uint8Array): Promise<void> }

export async function misuse() {
  run("bridge", ["--grpc"])
  execFile("gpg", ["--list-keys"])
  cp.exec("pass")
  const path = process.env.PATH
  const name = process["env"]
  const { argv } = process
  const all = globalThis.process
  await writeFile("/tmp/value", bytes)
  await handle.write(bytes)
  const flags = ["--grpc", "--log-imap", "all"]
  const more = `--log-smtp`
  const loaded = await import("@grpc/proto-loader")
  const signed = await import(`openpgp`)
  setTimeout(() => {}, Date.now())
  return [Metadata, readKey, env, path, name, argv, all, flags, more, loaded, signed]
}
