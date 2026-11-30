import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"
import { createFakeBridge } from "./bridge.js"

const writeAtomic = (path, text) => {
  const temporary = `${path}.${randomUUID()}.tmp`
  writeFileSync(temporary, text)
  renameSync(temporary, path)
}

function alive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on("data", (chunk) => chunks.push(chunk))
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    request.on("error", reject)
  })
}

export async function runFakeBridge(options) {
  const args = process.argv.slice(2)
  if (args.includes("--version")) {
    process.stdout.write(`Proton Mail Bridge ${options.version}\n`)
    return
  }
  if (!args.includes("--grpc")) {
    process.stderr.write("no frontend specified\n")
    process.exit(2)
  }
  const parentAt = args.indexOf("--parent-pid")
  const parentPid = parentAt === -1 ? undefined : Number(args[parentAt + 1])
  const env = process.env
  const data = join(env.XDG_DATA_HOME, "protonmail", "bridge-v3")
  mkdirSync(data, { recursive: true })
  const cache = join(env.XDG_CACHE_HOME, "protonmail", "bridge-v3")
  mkdirSync(cache, { recursive: true })
  const lockPath = join(cache, "bridge-v3.lock")
  if (existsSync(lockPath)) {
    const holder = Number(readFileSync(lockPath, "utf8"))
    if (holder !== process.pid && alive(holder)) {
      process.stderr.write("another instance is running\n")
      process.exit(1)
    }
  }
  writeFileSync(lockPath, String(process.pid))
  writeFileSync(
    join(data, "fake-launch.json"),
    JSON.stringify({
      args,
      environment: Object.keys(env).sort(),
      cwd: process.cwd(),
      pid: process.pid,
    }),
  )
  const bridge = await createFakeBridge({
    config: env.XDG_CONFIG_HOME,
    data: env.XDG_DATA_HOME,
    tmp: env.TMPDIR,
    version: options.version,
    syncMs: options.syncMs,
  })
  const exit = async (code) => {
    await bridge.close().catch(() => {})
    process.exit(code)
  }
  const restart = () => {
    spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: "ignore", env }).unref()
    void exit(0)
  }
  bridge.onQuit(() => void exit(0))
  bridge.onRestart(restart)
  if (parentPid !== undefined) {
    setInterval(() => {
      if (!alive(parentPid)) void exit(0)
    }, 5000).unref()
  }
  const commands = {
    ...bridge.admin,
    restart: () => {
      setTimeout(restart, 10)
    },
    crash: () => {
      setTimeout(() => process.exit(1), 10)
    },
    pid: () => process.pid,
  }
  const admin = createServer(async (request, response) => {
    try {
      const { command, args: given = [] } = JSON.parse(await readBody(request))
      const handler = commands[command]
      if (handler === undefined) throw new Error(`no admin command ${command}`)
      const result = await handler(...given)
      response.writeHead(200, { "content-type": "application/json" })
      response.end(JSON.stringify({ result: result ?? null }))
    } catch (error) {
      response.writeHead(500, { "content-type": "application/json" })
      response.end(JSON.stringify({ error: error.message }))
    }
  })
  await new Promise((resolve) => admin.listen(0, "127.0.0.1", resolve))
  writeAtomic(
    join(env.XDG_CONFIG_HOME, "protonmail", "bridge-v3", "fake-admin.json"),
    JSON.stringify({ port: admin.address().port, pid: process.pid }),
  )
}
