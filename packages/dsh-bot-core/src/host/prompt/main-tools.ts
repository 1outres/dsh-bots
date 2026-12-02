import type { BotSessionKind, BotToolOffer } from "../../internal"

export const HANDED_SESSION_KINDS = [
  "delegated",
  "schedule",
] as const satisfies readonly BotSessionKind[]

export type MainToolsSessionKind = "main" | (typeof HANDED_SESSION_KINDS)[number]

export const isMainToolsSession = (kind: BotSessionKind): kind is MainToolsSessionKind =>
  kind === "main" || (HANDED_SESSION_KINDS as readonly BotSessionKind[]).includes(kind)

const offeredTo = (offer: BotToolOffer, kind: BotSessionKind) => offer.sessions.includes(kind)

const lacks = (session: MainToolsSessionKind) => (offer: BotToolOffer) =>
  session === "main"
    ? HANDED_SESSION_KINDS.some((kind) => !offeredTo(offer, kind))
    : !offeredTo(offer, session)

export function mainOnlyTools(
  offers: readonly BotToolOffer[],
  session: BotSessionKind,
): readonly string[] {
  if (!isMainToolsSession(session)) return []
  const mains = offers.filter((offer) => offeredTo(offer, "main"))
  const missing = mains.filter(lacks(session))
  const families = [...new Set(missing.map((offer) => offer.family))]
  return families.flatMap((family) => {
    const all = mains.filter((offer) => offer.family === family)
    const gone = missing.filter((offer) => offer.family === family)
    return gone.length === all.length && all.length > 1
      ? [`${family}_*`]
      : gone.map((offer) => offer.name)
  })
}
