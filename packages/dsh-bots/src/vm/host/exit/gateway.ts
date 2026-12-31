import { z } from "zod"
import {
  type CommandAnswer,
  EXIT_CHECK_URL,
  type ExitGateway,
  type ExitLink,
  type ExitProbe,
  type GatewaySetup,
  type GatewayStatus,
  type RunInGateway,
} from "./contract"

export const GATEWAY_PROGRAM = "/opt/dsh-exit/bin/dsh-exit"

export class GatewayError extends Error {
  override readonly name = "GatewayError"

  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(`the exit gateway failed: ${detail}`)
  }
}

const failureSchema = z.object({
  ok: z.literal(false),
  error: z.object({ code: z.string().regex(/^[a-z_]{1,40}$/), message: z.string().max(2000) }),
})

const successSchema = z.object({ ok: z.literal(true), result: z.unknown() })

const answerSchema = z.discriminatedUnion("ok", [successSchema, failureSchema])

const linkSchema = z.object({ slot: z.number(), nic_mac: z.string(), bot_mac: z.string() })

const statusSchema = z
  .discriminatedUnion("state", [
    z.object({ state: z.literal("locked"), rules: z.string() }),
    z.object({ state: z.literal("broken"), rules: z.string(), reason: z.string() }),
    z.object({
      state: z.literal("open"),
      rules: z.string(),
      public_key: z.string(),
      relay: z.object({ address: z.string(), port: z.number(), public_key: z.string() }),
      address: z.string(),
      links: z.array(linkSchema),
      handshake_age_s: z.number().nullable(),
      default_route: z.enum(["tunnel", "other"]),
      dhcp: z.enum(["active", "inactive"]),
    }),
  ])
  .transform((status): GatewayStatus => {
    if (status.state !== "open") return status
    const { relay } = status
    return {
      state: "open",
      rules: status.rules,
      publicKey: status.public_key,
      relay: { address: relay.address, port: relay.port, publicKey: relay.public_key },
      address: status.address,
      links: status.links.map((link) => ({
        slot: link.slot,
        nicMac: link.nic_mac,
        botMac: link.bot_mac,
      })),
      handshakeAgeS: status.handshake_age_s,
      defaultRoute: status.default_route,
      dhcp: status.dhcp,
    }
  })

const exitProbeSchema: z.ZodType<ExitProbe> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("answered"), ip: z.string(), mullvad: z.boolean() }),
  z.object({ kind: z.literal("unreachable"), reason: z.string() }),
])

const hostProbeSchema = z.object({
  answered: z.array(z.string()),
  passed: z.array(z.enum(["input", "forward"])),
})

const badAnswer = (what: string) => new GatewayError("bad_answer", what)

function resultOf<T>(answer: CommandAnswer, schema: z.ZodType<T>): T {
  if (answer.code !== 0) throw badAnswer(`its program ended with exit code ${answer.code}`)
  let value: unknown
  try {
    value = JSON.parse(answer.stdout)
  } catch {
    throw badAnswer("its program did not answer with JSON")
  }
  const reply = answerSchema.safeParse(value)
  if (!reply.success) throw badAnswer("its program gave an unknown answer")
  if (!reply.data.ok) throw new GatewayError(reply.data.error.code, reply.data.error.message)
  const result = schema.safeParse(reply.data.result)
  if (!result.success) throw badAnswer("its program gave an unknown result")
  return result.data
}

const linksBody = (links: readonly ExitLink[]) =>
  links.map(({ slot, nicMac, botMac }) => ({ slot, nic_mac: nicMac, bot_mac: botMac }))

const NO_SECRET = (text: string) => text

function setupBody(setup: GatewaySetup, privateKey: string) {
  const { relay, address } = setup.tunnel
  return {
    wan_mac: setup.wanMac,
    tunnel: {
      private_key: privateKey,
      address,
      relay: { address: relay.address, port: relay.port, public_key: relay.publicKey },
    },
    links: linksBody(setup.links),
  }
}

export function createExitGateway(run: RunInGateway, lockDeadline: () => AbortSignal): ExitGateway {
  async function call<T>(
    command: string,
    body: unknown,
    schema: z.ZodType<T>,
    signal: AbortSignal,
    withoutSecret: (text: string) => string = NO_SECRET,
  ): Promise<T> {
    const input = new TextEncoder().encode(body === undefined ? "" : JSON.stringify(body))
    try {
      return resultOf(await run([GATEWAY_PROGRAM, command], input, signal), schema)
    } catch (error) {
      if (error instanceof GatewayError) {
        throw new GatewayError(error.code, withoutSecret(error.detail))
      }
      const reason = error instanceof Error ? error.message : String(error)
      throw new GatewayError("unreachable", withoutSecret(reason))
    } finally {
      input.fill(0)
    }
  }

  const lock = (signal: AbortSignal) => call("lock", undefined, statusSchema, signal)

  async function orLocked(
    change: () => Promise<GatewayStatus>,
    withoutSecret: (text: string) => string = NO_SECRET,
  ): Promise<GatewayStatus> {
    try {
      return await change()
    } catch (error) {
      const why = error instanceof GatewayError ? error.detail : String(error)
      const after = await lock(lockDeadline()).catch((failure: GatewayError) => failure)
      if (after instanceof GatewayError) {
        throw new GatewayError(
          "not_locked",
          withoutSecret(`${why}; then the lock failed: ${after.detail}`),
        )
      }
      if (after.state !== "locked") {
        throw new GatewayError("not_locked", `${why}; then it was still ${after.state}`)
      }
      throw error
    }
  }

  return {
    status: (signal) => call("status", undefined, statusSchema, signal),
    lock,
    apply: (setup, signal) =>
      setup.tunnel.privateKey.use((key) => {
        const withoutKey = (text: string) => text.replaceAll(key, "[private key]")
        return orLocked(
          () => call("apply", setupBody(setup, key), statusSchema, signal, withoutKey),
          withoutKey,
        )
      }),
    setLinks: (links, signal) =>
      orLocked(() => call("links", { links: linksBody(links) }, statusSchema, signal)),
    probeExit: (signal) => call("probe-exit", { url: EXIT_CHECK_URL }, exitProbeSchema, signal),
    async probeHost(question, signal) {
      const { addresses } = question
      const body = { addresses, bridges: question.bridges }
      return { asked: addresses, ...(await call("probe-host", body, hostProbeSchema, signal)) }
    },
  }
}
