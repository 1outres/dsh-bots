import type { MatrixTables } from "./domain"

export async function adoptHomeRecords(
  tables: Pick<MatrixTables, "cards" | "digests" | "incidents">,
  botId: string,
  roomId: string,
): Promise<void> {
  for (const records of [tables.cards, tables.digests, tables.incidents] as const) {
    for (const [key, value] of [...records.entries()]) {
      if (value.botId === botId && value.roomId !== roomId) await records.delete(key)
    }
  }
}

export async function forgetBotRecords(
  tables: Pick<MatrixTables, "homes" | "cursors" | "cards" | "digests" | "incidents">,
  botId: string,
): Promise<void> {
  await tables.homes.delete(botId)
  await tables.cursors.delete(botId)
  for (const records of [tables.cards, tables.digests, tables.incidents] as const) {
    for (const [key, value] of [...records.entries()]) {
      if (value.botId === botId) await records.delete(key)
    }
  }
}

export async function forgetDeletedBots(
  tables: MatrixTables,
  keep: (botId: string) => boolean,
): Promise<void> {
  const known = [tables.accounts, tables.homes, tables.cursors].flatMap((records) =>
    [...records.entries()].map(([, value]) => value.botId),
  )
  for (const botId of new Set(known)) {
    if (keep(botId)) continue
    await tables.accounts.delete(botId)
    await forgetBotRecords(tables, botId)
  }
}
