import type { SpaceViewer } from "../../shared/spaces"

export interface SpaceUpgradeConnection {
  readonly spaceId: string
  readonly access: string
  readonly viewer: SpaceViewer
  close(): void
}

export interface SpaceUpgradeRegistration extends SpaceUpgradeConnection {
  readonly expiresAt: number | null
}

export interface SpaceUpgrades {
  count(spaceId: string): number
  open(connection: SpaceUpgradeRegistration): () => void
  close(matches: (connection: SpaceUpgradeConnection) => boolean): void
  dispose(): void
}

export function createSpaceUpgrades(): SpaceUpgrades {
  const open = new Set<SpaceUpgradeConnection>()

  const forget = (connection: SpaceUpgradeConnection) => {
    open.delete(connection)
  }

  return {
    count(spaceId) {
      let count = 0
      for (const connection of open) if (connection.spaceId === spaceId) count += 1
      return count
    },
    open(connection) {
      open.add(connection)
      return () => forget(connection)
    },
    close(matches) {
      for (const connection of [...open]) {
        if (!matches(connection)) continue
        forget(connection)
        connection.close()
      }
    },
    dispose() {
      for (const connection of [...open]) {
        forget(connection)
        connection.close()
      }
    },
  }
}
