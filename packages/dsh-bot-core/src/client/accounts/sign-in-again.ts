import type { ConnectionProviderView, ConnectionView } from "../../shared/connections"
import type { OAuthSignInRequest } from "./sign-in"

export interface ServiceChoice {
  readonly connectorId: string
  readonly name: string
  readonly held: boolean
}

export type SignInAgain =
  | { readonly kind: "start"; readonly request: OAuthSignInRequest }
  | { readonly kind: "choose"; readonly choices: readonly ServiceChoice[] }

export const initialSelection = (choices: readonly ServiceChoice[]): readonly string[] =>
  choices.map((choice) => choice.connectorId)

export function signInAgainRequestOf(
  choices: readonly ServiceChoice[],
  selected: readonly string[],
  connectionId: string,
): OAuthSignInRequest {
  return {
    services: choices
      .filter((choice) => choice.held || selected.includes(choice.connectorId))
      .map((choice) => choice.connectorId),
    connectionId,
  }
}

export function signInAgainBlocked(
  choices: readonly ServiceChoice[],
  selected: readonly string[],
): boolean {
  return signInAgainRequestOf(choices, selected, "").services.length === 0
}

export function signInAgainOf(
  provider: ConnectionProviderView,
  connection: ConnectionView,
): SignInAgain {
  const choices = provider.services.map((service) => ({
    connectorId: service.connectorId,
    name: service.name,
    held: connection.services.includes(service.connectorId),
  }))
  if (choices.some((choice) => !choice.held)) return { kind: "choose", choices }
  return {
    kind: "start",
    request: signInAgainRequestOf(choices, initialSelection(choices), connection.id),
  }
}
