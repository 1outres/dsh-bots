import { inspect } from "node:util"
import { describe, expect, it } from "vitest"
import { PrivateKey } from "../../../src/vm/host/exit/private-key"
import { parseTunnelConfig, TunnelConfigError } from "../../../src/vm/host/exit/tunnel-config"
import { publicKeyOf } from "../../../src/vm/node/wireguard-key"
import { PRIVATE_KEY, PUBLIC_KEY, RELAY_KEY, TUNNEL_TEXT } from "./support"

const problemOf = (text: string): TunnelConfigError => {
  try {
    parseTunnelConfig(text)
  } catch (error) {
    if (error instanceof TunnelConfigError) return error
    throw error
  }
  throw new Error("the configuration was accepted")
}

describe("a pasted WireGuard configuration", () => {
  it("is read with its IPv4 address, key and relay", () => {
    const config = parseTunnelConfig(TUNNEL_TEXT)
    expect(config.address).toBe("10.64.1.2")
    expect(config.relay).toEqual({ address: "192.0.2.1", port: 51820, publicKey: RELAY_KEY })
    expect(config.privateKey.use((text) => text)).toBe(PRIVATE_KEY)
  })

  it("may have Windows line ends and no DNS line", () => {
    const text = TUNNEL_TEXT.replace("DNS = 10.64.0.1\n", "").replaceAll("\n", "\r\n")
    expect(parseTunnelConfig(text).address).toBe("10.64.1.2")
  })

  it.each([
    ["nothing", "", "missing-section"],
    ["no peer", TUNNEL_TEXT.split("[Peer]")[0] as string, "missing-section"],
    ["two peers", `${TUNNEL_TEXT}\n[Peer]\nPublicKey = ${RELAY_KEY}\n`, "duplicate"],
    ["a key given twice", `${TUNNEL_TEXT}Endpoint = 192.0.2.2:51820\n`, "duplicate"],
    [
      "a kill switch",
      TUNNEL_TEXT.replace("DNS =", "PostUp = iptables -I OUTPUT\nDNS ="),
      "command",
    ],
    ["a wg-quick table", TUNNEL_TEXT.replace("DNS =", "Table = off\nDNS ="), "command"],
    ["a preshared key", `${TUNNEL_TEXT}PresharedKey = ${RELAY_KEY}\n`, "unsupported"],
    ["a line before a section", `PrivateKey = ${PRIVATE_KEY}\n${TUNNEL_TEXT}`, "syntax"],
    ["a line without a value", TUNNEL_TEXT.replace("DNS = 10.64.0.1", "DNS"), "syntax"],
    ["a short private key", TUNNEL_TEXT.replace(PRIVATE_KEY, "AAAA"), "private-key"],
    ["a bad relay key", TUNNEL_TEXT.replace(RELAY_KEY, "AAAA"), "relay-key"],
    ["no IPv4 address", TUNNEL_TEXT.replace("10.64.1.2/32,", ""), "address"],
    ["a wide address", TUNNEL_TEXT.replace("10.64.1.2/32", "10.64.1.2/24"), "address"],
    ["a host name relay", TUNNEL_TEXT.replace("192.0.2.1:", "relay.example:"), "endpoint"],
    ["an IPv6 relay", TUNNEL_TEXT.replace("192.0.2.1:", "[2001:db8::1]:"), "endpoint"],
    ["a port out of range", TUNNEL_TEXT.replace("51820", "70000"), "endpoint"],
    ["a split tunnel", TUNNEL_TEXT.replace("0.0.0.0/0", "10.0.0.0/8"), "allowed-ips"],
    ["another DNS server", TUNNEL_TEXT.replace("10.64.0.1", "100.64.0.7"), "dns"],
  ])("is refused with %s", (_what, text, code) => {
    expect(problemOf(text).code).toBe(code)
  })

  it("never shows a key in a refusal", () => {
    const pasted = [
      `[Interface]\n${PRIVATE_KEY}\n`,
      `[Interface]\nPrivateKey ${PRIVATE_KEY}\n`,
      `[${PRIVATE_KEY}]\n`,
      `${PRIVATE_KEY}\n`,
      `[Interface]\nPrivatekeey = ${PRIVATE_KEY}\n`,
      TUNNEL_TEXT.replace(PRIVATE_KEY, `${PRIVATE_KEY}x`),
      TUNNEL_TEXT.replace("192.0.2.1:51820", PRIVATE_KEY),
      TUNNEL_TEXT.replace("10.64.1.2/32", PRIVATE_KEY),
    ]
    for (const text of pasted) {
      const problem = problemOf(text)
      expect(inspect(problem, { depth: null })).not.toContain(PRIVATE_KEY.slice(0, 12))
    }
  })
})

describe("a private key", () => {
  const key = PrivateKey.parse(PRIVATE_KEY) as PrivateKey

  it("does not appear when it is printed, logged or serialized", () => {
    const shown = [
      String(key),
      `${key}`,
      JSON.stringify({ key }),
      inspect(key, { showHidden: true, depth: null }),
      inspect({ nested: { key } }, { depth: null }),
      Object.values(key).join(),
    ]
    for (const text of shown) expect(text).not.toContain(PRIVATE_KEY.slice(0, 12))
  })

  it("gives its public key", () => {
    expect(publicKeyOf(key)).toBe(PUBLIC_KEY)
  })

  it("is refused when it is not 32 bytes of base64", () => {
    for (const text of ["", "AAAA", PRIVATE_KEY.slice(1), `${PRIVATE_KEY.slice(0, 42)}B=`]) {
      expect(PrivateKey.parse(text)).toBeUndefined()
    }
  })
})
