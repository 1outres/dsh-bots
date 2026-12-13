import { execFile } from "node:child_process"

function baseEnv() {
  return {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
  }
}

export function bw(args, { env = {}, input } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "bw",
      args,
      {
        env: { ...baseEnv(), ...env },
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`bw ${args.join(" ")} failed: ${stderr.slice(0, 500)}`))
        } else {
          resolve(stdout)
        }
      },
    )
    child.stdin.end(input ?? "")
  })
}

export async function bwJson(args, options) {
  const out = await bw(args, options)
  return out.trim() ? JSON.parse(out) : undefined
}

export async function openSession({ server, clientId, clientSecret, masterPassword }) {
  await bw(["logout"]).catch(() => undefined)
  await bw(["config", "server", server])
  await bw(["login", "--apikey"], { env: { BW_CLIENTID: clientId, BW_CLIENTSECRET: clientSecret } })
  const session = await bw(["unlock", "--passwordenv", "BW_PASSWORD", "--raw"], {
    env: { BW_PASSWORD: masterPassword },
  })
  return session.trim()
}

export function encodeItem(item) {
  return Buffer.from(JSON.stringify(item), "utf8").toString("base64")
}
