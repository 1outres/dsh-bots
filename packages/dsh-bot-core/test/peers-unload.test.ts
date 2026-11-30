import { describe, expect, it } from "vitest"
import {
  PEERS_DOMAIN,
  type PeerGroupRecord,
  type PeerMemberRecord,
  type PeerMessageRecord,
} from "../src/host/peers/domain"
import { createPeerStore } from "../src/host/peers/store"
import type { BotTable } from "../src/host/registry"
import { createStorageLifetime } from "../src/host/storage/lifetime"
import { memoryFacility } from "./support/storage-facility"

interface PeersDomain {
  table(name: "groups"): BotTable<PeerGroupRecord>
  table(name: "members"): BotTable<PeerMemberRecord>
  table(name: "messages"): BotTable<PeerMessageRecord>
  close(): Promise<void>
}

const group = { name: "Team", purpose: "work", createdAt: 1 }

describe("bot groups at unload", () => {
  it("stores every record of a change that was being written when the unload began", async () => {
    const memory = memoryFacility()
    const lifetime = createStorageLifetime()
    const domain = await lifetime.open(() => memory.open<PeersDomain>(PEERS_DOMAIN))
    const store = createPeerStore({
      peerGroups: domain.table("groups"),
      peerMembers: domain.table("members"),
      peerMessages: domain.table("messages"),
      keptMessages: 500,
      queue: lifetime.queue(),
    })
    const held = memory.holdWrite("dsh_bot_peers")
    const changing = store.change(() => ({
      writes: [
        { kind: "put-group", groupId: "g1", record: group },
        { kind: "put-member", botId: "nova", record: { groupId: "g1", role: "lead", joinedAt: 1 } },
        { kind: "put-member", botId: "pico", record: { groupId: "g1", role: "help", joinedAt: 1 } },
      ],
      result: "done",
    }))
    await held.reached
    const closing = lifetime.close()
    held.release()
    await expect(changing).resolves.toBe("done")
    await closing
    expect(Object.keys(memory.records("dsh_bot_peers", "groups"))).toEqual(["g1"])
    expect(Object.keys(memory.records("dsh_bot_peers", "members")).sort()).toEqual(["nova", "pico"])
    expect(memory.log.at(-1)).toBe("close dsh_bot_peers")
  })
})
