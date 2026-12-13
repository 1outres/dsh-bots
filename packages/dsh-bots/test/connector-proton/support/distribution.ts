import { createHash } from "node:crypto"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { gzipSync } from "node:zlib"
import * as openpgp from "openpgp"
import type { BridgeRelease, SigningKey } from "../../../src/connector-proton/host/bridge/release"

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

export interface TarEntry {
  readonly name: string
  readonly data?: Uint8Array
  readonly type?: "0" | "1" | "2" | "5" | "x" | "g" | "L" | "K"
  readonly mode?: number
}

const BLOCK = 512

function octal(value: number, length: number): string {
  return `${value.toString(8).padStart(length - 1, "0")}\0`
}

function header(entry: TarEntry, size: number): Uint8Array {
  const block = new Uint8Array(BLOCK)
  const write = (text: string, at: number) => block.set(new TextEncoder().encode(text), at)
  write(entry.name.slice(0, 100), 0)
  write(octal(entry.mode ?? 0o644, 8), 100)
  write(octal(0, 8), 108)
  write(octal(0, 8), 116)
  write(octal(size, 12), 124)
  write(octal(0, 12), 136)
  write("        ", 148)
  write(entry.type ?? "0", 156)
  write("ustar  \0", 257)
  const sum = block.reduce((total, byte) => total + byte, 0)
  write(`${sum.toString(8).padStart(6, "0")}\0 `, 148)
  return block
}

export function tarOf(entries: readonly TarEntry[]): Uint8Array {
  const parts: Uint8Array[] = []
  for (const entry of entries) {
    const data = entry.data ?? new Uint8Array()
    parts.push(header(entry, data.length), data)
    const rest = (BLOCK - (data.length % BLOCK)) % BLOCK
    parts.push(new Uint8Array(rest))
  }
  parts.push(new Uint8Array(BLOCK * 2))
  return new Uint8Array(Buffer.concat(parts))
}

export function paxRecord(key: string, value: string): Uint8Array {
  const body = ` ${key}=${value}\n`
  let length = body.length + 1
  while (`${length}${body}`.length !== length) length += 1
  return new TextEncoder().encode(`${length}${body}`)
}

export const tgzOf = (entries: readonly TarEntry[]) => new Uint8Array(gzipSync(tarOf(entries)))

export interface TestSigner {
  readonly key: SigningKey
  sign(data: Uint8Array): Promise<Uint8Array>
}

export async function testSigner(): Promise<TestSigner> {
  const { privateKey, publicKey } = await openpgp.generateKey({
    type: "ecc",
    curve: "curve25519Legacy",
    userIDs: [{ name: "dsh-bots test", email: "test@example.invalid" }],
    format: "armored",
  })
  const signing = await openpgp.readPrivateKey({ armoredKey: privateKey })
  const fingerprint = signing.getFingerprint()
  return {
    key: { armored: publicKey, fingerprint },
    async sign(data) {
      const message = await openpgp.createMessage({ binary: data })
      return openpgp.sign({ message, signingKeys: signing, detached: true, format: "binary" })
    },
  }
}

export interface DownloadServer {
  readonly base: string
  readonly requests: string[]
  serve(name: string, data: Uint8Array): void
  redirect(name: string, to: string): void
  stall(name: string, how: "headers" | "body"): void
  claim(name: string, length: number): void
  close(): Promise<void>
}

export const loopbackHttp = (url: URL) =>
  url.protocol === "https:" || (url.protocol === "http:" && url.hostname === "127.0.0.1")

export const testLater = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

export async function downloadServer(): Promise<DownloadServer> {
  const files = new Map<string, Uint8Array>()
  const redirects = new Map<string, string>()
  const stalls = new Map<string, "headers" | "body">()
  const claims = new Map<string, number>()
  const requests: string[] = []
  const server = createServer((request, response) => {
    const name = (request.url ?? "/").slice(1)
    requests.push(name)
    const to = redirects.get(name)
    if (to !== undefined) {
      response.writeHead(302, { location: to }).end()
      return
    }
    const stall = stalls.get(name)
    if (stall === "headers") return
    if (stall === "body") {
      response.writeHead(200, { "content-length": "1000" })
      response.write("x")
      return
    }
    const claimed = claims.get(name)
    if (claimed !== undefined) {
      response.writeHead(200, { "content-length": String(claimed) })
      response.write("x")
      return
    }
    const data = files.get(name)
    if (data === undefined) {
      response.writeHead(404).end()
      return
    }
    response.writeHead(200, { "content-length": String(data.length) }).end(Buffer.from(data))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}/`,
    requests,
    serve: (name, data) => void files.set(name, data),
    redirect: (name, to) => void redirects.set(name, to),
    stall: (name, how) => void stalls.set(name, how),
    claim: (name, length) => void claims.set(name, length),
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

export interface PublishedBridge {
  readonly release: BridgeRelease
  readonly archive: Uint8Array
  readonly signature: Uint8Array
}

export async function publishBridge(
  server: DownloadServer,
  signer: TestSigner,
  binary: Uint8Array,
  version = "9.9.9",
): Promise<PublishedBridge> {
  const archive = tgzOf([
    { name: "./", type: "5" },
    { name: "./LICENSE", data: new TextEncoder().encode("GPL") },
    { name: "./proton-bridge", data: new TextEncoder().encode("launcher"), mode: 0o755 },
    { name: "./bridge", data: binary, mode: 0o755 },
  ])
  const name = `bridge_${version}_linux_update.tgz`
  const signature = await signer.sign(archive)
  server.serve(name, archive)
  server.serve(`${name}.sig`, signature)
  return {
    archive,
    signature,
    release: {
      version,
      downloadBase: server.base,
      archive: name,
      archiveSha256: sha256(archive),
      binarySha256: sha256(binary),
      signingKey: signer.key,
    },
  }
}
