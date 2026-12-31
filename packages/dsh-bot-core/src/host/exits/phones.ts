import type {
  BotEnvironmentExits,
  BotEnvironmentPhones,
  BotExitPhones,
  BotExitRecords,
} from "../../exits-contract"
import type { ExitPhone, PhonePath } from "../../shared/exits"

export interface ExitPhonesDeps {
  readonly records: Pick<BotExitRecords, "exits" | "route" | "subscribe">
  exits(): Pick<BotEnvironmentExits, "phones" | "subscribe"> | undefined
  onEnvironment(listener: () => void): () => void
}

type Way =
  | { readonly kind: "direct" }
  | { readonly kind: "closed"; readonly reason: string }
  | { readonly kind: "exit"; readonly exitId: string; readonly phones: BotEnvironmentPhones }

const closed = (reason: string) => ({ kind: "closed" as const, reason })

export function createExitPhones({ records, exits, onEnvironment }: ExitPhonesDeps): BotExitPhones {
  function wayOf(botId: string): Way {
    const record = records.route(botId)
    if (record === undefined) return closed("the bot has no route stored")
    if (record.route.kind === "direct") return { kind: "direct" }
    if (record.hold !== null) return closed(`the bot is on hold: ${record.hold.reason}`)
    const phones = exits()?.phones
    return phones === undefined
      ? closed("no bot environment with VPN exits is registered")
      : { kind: "exit", exitId: record.route.exitId, phones }
  }

  const attached = (phoneId: string) =>
    [...records.exits().values()].some(({ phones = [] }) =>
      phones.some((phone) => phone.phoneId === phoneId),
    )

  async function onExit(
    botId: string,
    work: (phones: BotEnvironmentPhones, exitId: string) => Promise<void>,
  ): Promise<void> {
    const way = wayOf(botId)
    if (way.kind === "closed") throw new Error(way.reason)
    if (way.kind === "exit") await work(way.phones, way.exitId)
  }

  return {
    path(botId: string, phone: ExitPhone): PhonePath {
      const way = wayOf(botId)
      return way.kind === "exit" ? way.phones.path(way.exitId, botId, phone) : way
    },
    check: (botId, phone, signal) =>
      onExit(botId, (phones, exitId) => phones.check(exitId, botId, phone, signal)),
    attach: (botId, phone, signal) =>
      onExit(botId, (phones, exitId) => phones.attach(exitId, botId, phone, signal)),
    attached,
    async detach(phoneId) {
      if (!attached(phoneId)) return
      const phones = exits()?.phones
      if (phones === undefined) throw new Error("no bot environment with VPN exits is registered")
      await phones.detach(phoneId)
    },
    subscribe(listener) {
      let offExits = exits()?.subscribe(listener)
      const offs = [
        records.subscribe(() => listener()),
        onEnvironment(() => {
          offExits?.()
          offExits = exits()?.subscribe(listener)
          listener()
        }),
      ]
      return () => {
        offExits?.()
        for (const off of offs) off()
      }
    },
  }
}
