import { z } from "zod"
import type { BotRouteRecord, ExitRecord } from "../../shared/exits"

const id = z.string().min(1)
const at = z.number().int().nonnegative()
const wireguardKey = z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]=$/)
const interfaceName = z.string().regex(/^[a-z][a-z0-9-]{0,14}$/)
const holdSchema = z.strictObject({ reason: id, at }).nullable()
const stamp = { hold: holdSchema, revision: z.number().int().positive(), updatedAt: at }

export const routeRecordSchema = z.union([
  z.strictObject({
    route: z.strictObject({ kind: z.literal("direct") }),
    releasedFrom: id.nullable(),
    ...stamp,
  }),
  z.strictObject({
    route: z.strictObject({ kind: z.literal("exit"), exitId: id }),
    releasedFrom: z.null(),
    ...stamp,
  }),
]) satisfies z.ZodType<BotRouteRecord>

export const exitRecordSchema = z.strictObject({
  label: id,
  publicKey: wireguardKey,
  address: z.ipv4(),
  relay: z.strictObject({
    address: z.ipv4(),
    port: z.number().int().min(1).max(65535),
    publicKey: wireguardKey,
  }),
  links: z
    .array(
      z
        .strictObject({
          botId: id,
          network: interfaceName,
          slot: z.number().int().min(1).max(254),
        })
        .readonly(),
    )
    .readonly(),
  quarantine: holdSchema,
  createdAt: at,
}) satisfies z.ZodType<ExitRecord>

export const EXITS_DOMAIN = {
  name: "dsh_bot_exits",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: {
    exits: { valueSchema: exitRecordSchema },
    routes: { valueSchema: routeRecordSchema },
  },
} as const
