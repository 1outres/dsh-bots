import { dirname } from "node:path"
import type { BridgeServerConfig } from "./api"

export function parseServerConfig(text: string, socketDirectory: string): BridgeServerConfig {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error("grpcServerConfig.json is not JSON")
  }
  if (typeof value !== "object" || value === null) {
    throw new Error("grpcServerConfig.json is not an object")
  }
  const { cert, token, fileSocketPath } = value as Record<string, unknown>
  if (typeof fileSocketPath !== "string" || fileSocketPath === "") {
    throw new Error("grpcServerConfig.json has no socket path")
  }
  if (dirname(fileSocketPath) !== socketDirectory) {
    throw new Error(`grpcServerConfig.json names a socket outside ${socketDirectory}`)
  }
  if (typeof cert !== "string" || !cert.includes("BEGIN CERTIFICATE")) {
    throw new Error("grpcServerConfig.json has no certificate")
  }
  if (typeof token !== "string" || token === "")
    throw new Error("grpcServerConfig.json has no token")
  return { socketPath: fileSocketPath, certificate: cert, token }
}
