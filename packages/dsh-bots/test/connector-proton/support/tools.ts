import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export function executable(path: string, body: string): string {
  writeFileSync(path, `#!${process.execPath}\n${body}`)
  chmodSync(path, 0o755)
  return path
}

export interface FakeTools {
  readonly directory: string
  readonly gpg: string
  readonly pass: string
  readonly gpgconf: string
}

const GPGCONF = `const { appendFileSync, writeFileSync } = require("node:fs")
const home = process.env.GNUPGHOME
appendFileSync(home + "/gpgconf-calls", process.argv.slice(2).join(" ") + "\\n")
writeFileSync(home + "/gpgconf-environment", JSON.stringify({ env: process.env, cwd: process.cwd() }))
`

const GPG = `const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs")
const home = process.env.GNUPGHOME
const args = process.argv.slice(2)
appendFileSync(home + "/calls", args.join(" ") + "\\n")
writeFileSync(home + "/environment", JSON.stringify(process.env))
if (args.includes("--quick-gen-key")) {
  writeFileSync(home + "/secret", "0123456789ABCDEF0123456789ABCDEF01234567")
} else if (args.includes("--list-secret-keys") && existsSync(home + "/secret")) {
  const fpr = readFileSync(home + "/secret", "utf8")
  process.stdout.write("sec:u:255:22:89ABCDEF01234567:1::::::scESC:::+:::23::0:\\nfpr:::::::::" + fpr + ":\\n")
}
`

const PASS = `const { appendFileSync, writeFileSync } = require("node:fs")
const store = process.env.PASSWORD_STORE_DIR
const args = process.argv.slice(2)
appendFileSync(store + "/../pass-calls", args.join(" ") + "\\n")
if (args[0] === "init") writeFileSync(store + "/.gpg-id", args[1] + "\\n")
`

export function fakeKeychainTools(
  directory: string,
  options: { failInit?: boolean } = {},
): FakeTools {
  mkdirSync(directory, { recursive: true })
  const gpg = executable(join(directory, "gpg"), GPG)
  const pass = executable(
    join(directory, "pass"),
    options.failInit === true
      ? 'process.stderr.write("pass: cannot init\\n")\nprocess.exit(1)\n'
      : PASS,
  )
  const gpgconf = executable(join(directory, "gpgconf"), GPGCONF)
  return { directory, gpg, pass, gpgconf }
}
