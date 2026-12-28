import type { ConnectionView } from "@loutres/dsh-connectors/contract"

export function accountNameOf(
  connections: readonly ConnectionView[],
  connectionId: string,
): string {
  const connection = connections.find((candidate) => candidate.id === connectionId)
  if (connection === undefined) return connectionId
  const { email } = connection.account
  return email === undefined || email.toLowerCase() === connection.label.toLowerCase()
    ? connection.label
    : `${connection.label} <${email}>`
}
