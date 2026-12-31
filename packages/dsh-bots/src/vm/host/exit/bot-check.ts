import { egressProbeScript, egressReportOf } from "../egress-probe"
import { type BotView, EXIT_CHECK_URL, type ExitProbe } from "./contract"

const IPV6_TARGET = "2606:4700:4700::1111/443"

export function botCheckScript(): string {
  return [
    egressProbeScript(),
    `if body=$(curl -4 -sS --max-time 15 --max-filesize 65536 ${EXIT_CHECK_URL} 2>/dev/null); then echo "exit $(printf %s "$body" | tr -d '\\r\\n')"; else echo "exit-failed $?"; fi`,
    `if timeout 3 bash -c 'exec 3<>/dev/tcp/${IPV6_TARGET}' 2>/dev/null; then echo "ipv6 open"; else echo "ipv6 closed"; fi`,
    "echo end",
  ].join("\n")
}

const unreadable = (what: string) => new Error(`the check inside the bot's VM ${what}`)

function exitOf(lines: readonly string[]): ExitProbe {
  const failed = lines.find((line) => line.startsWith("exit-failed "))
  if (failed !== undefined) {
    const code = failed.slice("exit-failed ".length)
    return { kind: "unreachable", reason: `curl failed (exit ${code})` }
  }
  const line = lines.find((candidate) => candidate.startsWith("exit "))
  if (line === undefined) throw unreadable("printed no exit address")
  let answer: unknown
  try {
    answer = JSON.parse(line.slice("exit ".length))
  } catch {
    throw unreadable("got an answer that is not JSON")
  }
  const { ip, mullvad_exit_ip: mullvad } = (answer ?? {}) as Readonly<Record<string, unknown>>
  if (typeof ip !== "string" || typeof mullvad !== "boolean") {
    throw unreadable("got an answer without an address")
  }
  return { kind: "answered", ip, mullvad }
}

export function botCheckOf(stdout: string): BotView {
  const lines = stdout.split("\n").map((line) => line.trim())
  if (!lines.includes("end")) throw unreadable("was cut short")
  const ipv6 = /^ipv6 (open|closed)$/m.exec(stdout)?.[1] as BotView["ipv6"] | undefined
  if (ipv6 === undefined) throw unreadable("printed no IPv6 result")
  const report = egressReportOf(stdout, 0)
  if (report.state === "unmeasured") throw unreadable(`failed: ${report.reason}`)
  return {
    exit: exitOf(lines),
    ipv6,
    reached: report.state === "open" ? report.reached : [],
  }
}
