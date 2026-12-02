import { type PartyTurn, type TurnOutsider, tookIn } from "../turns/parties"

export const UNSEEN_TURN =
  "Workspace sessions can be used only in a turn bot-core saw start; try again in your next turn"

export type WorkspaceAuthority =
  | { readonly kind: "owner" }
  | { readonly kind: "unseen" }
  | {
      readonly kind: "outsiders"
      readonly turn: number
      readonly outsiders: readonly TurnOutsider[]
    }

export function workspaceAuthorityOf(turn: PartyTurn | undefined): WorkspaceAuthority {
  if (turn === undefined) return { kind: "unseen" }
  if (!tookIn(turn, "other") && !tookIn(turn, "peer")) return { kind: "owner" }
  return { kind: "outsiders", turn: turn.turn, outsiders: turn.outsiders }
}
