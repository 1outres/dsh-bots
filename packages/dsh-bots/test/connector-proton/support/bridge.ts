import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type ManagedAnswer, SecretBytes } from "@loutres/dsh-bot-core"
import {
  createFakeBridge,
  type FakeAccount,
  type FakeBridge,
  PROTO_PATH,
} from "../../../../../dev/fake-proton-bridge/index.js"
import type { BridgeConnection } from "../../../src/connector-proton/host/bridge/api"
import { connectBridge } from "../../../src/connector-proton/host/bridge/grpc"
import { parseServerConfig } from "../../../src/connector-proton/host/bridge/server-config"
import {
  createProtonState,
  type ProtonState,
} from "../../../src/connector-proton/host/proton/state"

export const BOT_ACCOUNT: FakeAccount = {
  id: "user-bot",
  username: "bot",
  password: "correct horse",
  addresses: ["bot@proton.me", "bot.alias@pm.me"],
}

export interface InProcessBridge {
  readonly fake: FakeBridge
  readonly connection: BridgeConnection
  readonly state: ProtonState
  readonly root: string
  close(): Promise<void>
}

const later = (work: () => void, ms: number) => {
  const timer = setTimeout(work, ms)
  return () => clearTimeout(timer)
}

export async function inProcessBridge(accounts: readonly FakeAccount[] = [BOT_ACCOUNT]) {
  const root = mkdtempSync(join(tmpdir(), "pbs-"))
  const fake = await createFakeBridge({ config: root, data: root, tmp: root, version: "3.27.2" })
  for (const account of accounts) fake.admin.addAccount(account)
  let connection: BridgeConnection | undefined
  const state = createProtonState({
    calls: () => connection,
    certificates: root,
    newId: () => `tls-${Math.random().toString(36).slice(2)}`,
    later,
    answerMs: 2000,
    usersMs: 5000,
    warn: () => {},
  })
  state.connecting()
  connection = await connectBridge({
    config: parseServerConfig(readFileSync(fake.serverConfigPath, "utf8"), root),
    protoPath: PROTO_PATH,
    now: Date.now,
    onEvent: state.event,
  })
  await state.connected(connection)
  return {
    fake,
    connection,
    state,
    root,
    async close() {
      await connection?.close()
      await fake.close()
      rmSync(root, { recursive: true, force: true })
    },
  } satisfies InProcessBridge
}

const encoder = new TextEncoder()

export function answer(
  text: Record<string, string>,
  secrets: Record<string, string> = {},
): ManagedAnswer {
  return {
    text,
    secrets: Object.fromEntries(
      Object.entries(secrets).map(([key, value]) => [key, SecretBytes.from(encoder.encode(value))]),
    ),
  }
}

export const never = () => new AbortController().signal

export const until = async (check: () => boolean, tries = 300) => {
  for (let i = 0; i < tries && !check(); i += 1) await new Promise((r) => setTimeout(r, 10))
  if (!check()) throw new Error("the condition did not come true")
}
