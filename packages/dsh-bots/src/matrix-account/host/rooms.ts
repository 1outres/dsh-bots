import type { MatrixApi } from "../../matrix"

export interface AccountRoom {
  readonly roomId: string
  readonly membership: "join" | "invite"
  readonly name: string
  readonly avatarUrl?: string
  readonly encrypted: boolean
  readonly members?: number
  readonly people: readonly string[]
  readonly inviter?: string
}

interface State {
  readonly type: string
  readonly content: Readonly<Record<string, unknown>>
}

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined)

const contentOf = (states: readonly State[], type: string) =>
  states.filter((state) => state.type === type).at(-1)?.content

const STATE_TYPES = ["m.room.name", "m.room.avatar", "m.room.encryption", "m.room.member"]

export async function accountRooms(
  api: Pick<MatrixApi, "sync">,
  self: string,
  signal: AbortSignal,
): Promise<readonly AccountRoom[]> {
  const sync = await api.sync({
    timeoutMs: 0,
    filter: {
      presence: { not_types: ["*"] },
      account_data: { not_types: ["*"] },
      room: {
        timeline: { limit: 1 },
        state: { types: STATE_TYPES, lazy_load_members: true },
        ephemeral: { not_types: ["*"] },
        account_data: { not_types: ["*"] },
      },
    },
    signal,
  })
  const describe = (roomId: string, states: readonly State[], people: readonly string[]) => {
    const avatarUrl = text(contentOf(states, "m.room.avatar")?.url)
    return {
      roomId,
      name: text(contentOf(states, "m.room.name")?.name) ?? (people.join(", ") || roomId),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
      encrypted: contentOf(states, "m.room.encryption") !== undefined,
      people,
    }
  }
  const joined = [...sync.joined].map(([roomId, room]): AccountRoom => {
    const people = (room.heroes ?? []).filter((userId) => userId !== self)
    return {
      ...describe(roomId, [...room.state, ...room.timeline], people),
      membership: "join",
      ...(room.memberCount === undefined ? {} : { members: room.memberCount }),
    }
  })
  const invited = [...sync.invited].map(([roomId, states]): AccountRoom => {
    const inviter = states.find(
      (state) => state.type === "m.room.member" && state.stateKey === self,
    )?.sender
    return {
      ...describe(roomId, states, inviter === undefined ? [] : [inviter]),
      membership: "invite",
      ...(inviter === undefined ? {} : { inviter }),
    }
  })
  return [...invited, ...joined]
}
