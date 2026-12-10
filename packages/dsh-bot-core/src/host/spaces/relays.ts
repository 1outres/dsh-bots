import type { SpaceViewer } from "../../shared/spaces"

export interface SpaceRelay {
  readonly spaceId: string
  readonly access: string
  readonly viewer: SpaceViewer
  close(): void
}

export interface SpaceRelayRegistration extends SpaceRelay {
  readonly expiresAt: number | null
}

export interface SpaceRelays {
  count(spaceId: string): number
  open(relay: SpaceRelayRegistration): () => void
  close(matches: (relay: SpaceRelay) => boolean): void
  dispose(): void
}

export function createSpaceRelays(): SpaceRelays {
  const open = new Set<SpaceRelay>()

  const forget = (relay: SpaceRelay) => {
    open.delete(relay)
  }

  return {
    count(spaceId) {
      let count = 0
      for (const relay of open) if (relay.spaceId === spaceId) count += 1
      return count
    },
    open(relay) {
      open.add(relay)
      return () => forget(relay)
    },
    close(matches) {
      for (const relay of [...open]) {
        if (!matches(relay)) continue
        forget(relay)
        relay.close()
      }
    },
    dispose() {
      for (const relay of [...open]) {
        forget(relay)
        relay.close()
      }
    },
  }
}
