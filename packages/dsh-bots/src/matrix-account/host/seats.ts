export interface AccountSeats {
  holder(userId: string): string | undefined
  claim(userId: string, botId: string): (() => void) | undefined
}

export function createAccountSeats(): AccountSeats {
  const seats = new Map<string, { readonly botId: string }>()
  return {
    holder: (userId) => seats.get(userId)?.botId,
    claim(userId, botId) {
      const taken = seats.get(userId)
      if (taken !== undefined && taken.botId !== botId) return undefined
      const seat = { botId }
      seats.set(userId, seat)
      return () => {
        if (seats.get(userId) === seat) seats.delete(userId)
      }
    },
  }
}
