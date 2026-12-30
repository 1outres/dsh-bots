import { z } from "zod"

const id = z.string().min(1)

const installationSchema = z.object({ mark: id, androidId: id })

const routeSchema = z.object({ ssid: id, vlan: z.number().int() })

const inServiceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("setup"),
    mark: id,
    dirty: installationSchema.nullable(),
    next: id.nullable(),
  }),
  z.object({ kind: z.literal("free"), installation: installationSchema }),
  z.object({
    kind: z.literal("leased"),
    installation: installationSchema,
    botId: id,
    route: routeSchema.nullable(),
  }),
  z.object({
    kind: z.literal("kept"),
    installation: installationSchema,
    botId: id,
    route: routeSchema.nullable(),
  }),
])

const phoneStateSchema = z.discriminatedUnion("kind", [
  ...inServiceSchema.options,
  z.object({
    kind: z.literal("out"),
    why: z.enum(["broken", "retired"]),
    before: inServiceSchema,
  }),
])

const poolSchema = z.object({
  phones: z
    .array(
      z.object({
        phoneId: id,
        serial: id,
        online: z.boolean(),
        state: phoneStateSchema,
        since: z.number(),
      }),
    )
    .readonly(),
  waiting: z.array(z.object({ botId: id, reason: z.string(), since: z.number() })).readonly(),
})

export type Installation = Readonly<z.infer<typeof installationSchema>>
export type PhoneRoute = Readonly<z.infer<typeof routeSchema>>
export type InService = Readonly<z.infer<typeof inServiceSchema>>
export type PhoneState = Readonly<z.infer<typeof phoneStateSchema>>
export type Pool = Readonly<z.infer<typeof poolSchema>>
export type PhoneRecord = Pool["phones"][number]
export type WaitingBot = Pool["waiting"][number]

export const PHONE_DOMAIN = {
  name: "dsh_bot_phone",
  version: 1,
  compatibleVersions: [],
  invalidRecords: "backup-and-skip",
  tables: { pool: { valueSchema: poolSchema } },
} as const
