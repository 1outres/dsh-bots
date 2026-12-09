export const CLIENT_VERSION = "2026.11.1"

export function baseHeaders(): Record<string, string> {
  return {
    accept: "application/json",
    "user-agent": `Bitwarden_CLI/${CLIENT_VERSION} (LINUX)`,
    "bitwarden-client-name": "cli",
    "bitwarden-client-version": CLIENT_VERSION,
    "device-type": "25",
  }
}
