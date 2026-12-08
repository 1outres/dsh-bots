import type { Context } from "@deepseek-ai/cordis"
import { describe, expect, it } from "vitest"
import { createCheckRunner } from "../src/host/schedule/check"
import { jobRecordSchema } from "../src/host/schedule/domain"
import { changedJob, newJob } from "../src/host/schedule/jobs"
import { createScheduleTools, type ScheduleCaller } from "../src/host/schedule/tools"
import { CALL_SCHEDULE_TOOL, SCHEDULE_TOOL_AVAILABLE } from "../src/internal"
import BotScheduleTools, { MODE_RULE, SCHEDULE_DESCRIPTION } from "../src/plugins/schedule"
import { settle } from "./connectors-support"
import { DEEP, job, LIGHT, MINUTE, NOW, scheduleSetup, turnEnd } from "./schedule-support"
import { expectLosslessJson } from "./support/lossless"

describe("schedule jobs", () => {
  const delegates = [LIGHT, DEEP, { kind: "profile-default" }] as const
  const context = {
    botId: "b1",
    sessionId: "main-1",
    botTimezone: "Asia/Tokyo",
    now: NOW,
    delegates,
  }
  const at = (now: number) => ({ now, delegates })
  const separate = {
    name: "Feed",
    mode: "separate",
    schedule: { kind: "every", interval: "1h" },
    instruction: "Read the feed.",
  } as const

  it("takes the bot's zone unless given one, and a check's default time limit", () => {
    const created = newJob(
      {
        name: "Morning",
        mode: "main",
        schedule: { kind: "cron", expr: "0 9 * * *" },
        instruction: "Say good morning.",
        check: { command: "test -f flag" },
      },
      context,
    )
    expect(created).toMatchObject({
      timezone: "Asia/Tokyo",
      check: { command: "test -f flag", timeoutSeconds: 60 },
      nextRunAt: Date.parse("2026-11-24T00:00:00Z"),
      failureStreak: 0,
      enabled: true,
    })
    const paris = newJob(
      {
        name: "x",
        mode: "separate",
        schedule: { kind: "at", at: "2026-11-24T09:00" },
        instruction: "y",
        timezone: "Europe/Paris",
      },
      context,
    )
    expect(paris.nextRunAt).toBe(Date.parse("2026-11-24T08:00:00Z"))
  })

  it("restarts a changed schedule from now, skips what passed while disabled, removes a check", () => {
    const base = job({ check: { command: "c", timeoutSeconds: 10 }, nextRunAt: NOW - 90 * MINUTE })
    expect(changedJob(base, { name: "Renamed" }, at(NOW)).nextRunAt).toBe(NOW - 90 * MINUTE)
    expect(
      changedJob(base, { schedule: { kind: "every", interval: "10m" } }, at(NOW)).nextRunAt,
    ).toBe(NOW + 10 * MINUTE)
    const paused = changedJob(base, { enabled: false }, at(NOW))
    expect(changedJob(paused, { enabled: true }, at(NOW + MINUTE)).nextRunAt).toBe(
      NOW + 61 * MINUTE,
    )
    expect(changedJob(base, { check: null }, at(NOW))).not.toHaveProperty("check")
  })

  it("keeps a separate job's delegate model, named the way session_start names it", () => {
    expect(newJob(separate, context)).not.toHaveProperty("model")
    expect(newJob({ ...separate, model: "p/deep@high" }, context).model).toEqual(DEEP)
    expect(newJob({ ...separate, model: "profile-default" }, context).model).toEqual({
      kind: "profile-default",
    })
    expect(() => newJob({ ...separate, model: "p/other" }, context)).toThrow(
      'model: "p/other" is not one of your delegate models: p/light, p/deep@high, profile-default',
    )
    expect(() => newJob({ ...separate, model: "p/light" }, { ...context, delegates: [] })).toThrow(
      "model: this bot has no delegate models, so omit model; your owner adds delegates in the bot's settings",
    )
  })

  it("changes or removes a job's model, and keeps it when the change leaves it alone", () => {
    const base = job({ mode: "separate", model: LIGHT })
    expect(changedJob(base, { model: "p/deep@high" }, at(NOW)).model).toEqual(DEEP)
    expect(changedJob(base, { model: null }, at(NOW))).not.toHaveProperty("model")
    expect(changedJob(base, { name: "Renamed" }, { now: NOW, delegates: [] }).model).toEqual(LIGHT)
    expect(() => changedJob(base, { model: "p/other" }, at(NOW))).toThrow(
      /not one of your delegate/,
    )
  })

  it("refuses a model on a main job, judged on the job the input leads to", () => {
    const refusal = /only a separate job runs on a model of its own/
    expect(() => newJob({ ...separate, mode: "main", model: "p/light" }, context)).toThrow(refusal)
    const withModel = job({ mode: "separate", model: LIGHT })
    expect(() => changedJob(withModel, { mode: "main" }, at(NOW))).toThrow(refusal)
    expect(changedJob(withModel, { mode: "main", model: null }, at(NOW))).toMatchObject({
      mode: "main",
    })
    expect(changedJob(withModel, { mode: "main", model: null }, at(NOW))).not.toHaveProperty(
      "model",
    )
    expect(() => changedJob(job(), { model: "p/light" }, at(NOW))).toThrow(refusal)
    expect(changedJob(job(), { model: null }, at(NOW))).not.toHaveProperty("model")
  })

  it("reads jobs stored before jobs had a model", () => {
    expect(jobRecordSchema.parse(job())).not.toHaveProperty("model")
    expect(jobRecordSchema.parse(job({ mode: "separate", model: DEEP })).model).toEqual(DEEP)
    expect(
      jobRecordSchema.safeParse(job({ model: { kind: "fixed", provider: "p" } as never })).success,
    ).toBe(false)
  })
})

function toolsSetup(callerOf: (agentId: string) => ScheduleCaller) {
  const setup = scheduleSetup()
  let ids = 0
  let changes = 0
  const peerTurns = new Set<string>()
  const tools = createScheduleTools({
    caller: (_botId, token, agentId) =>
      token === "tok" ? callerOf(agentId) : { kind: "refused", reason: "stale revision" },
    store: setup.store,
    runner: setup.runner,
    changed: () => {
      changes += 1
    },
    botTimezone: () => "UTC",
    delegates: (botId) => setup.modelStore.get(botId).models.delegates,
    peerTurn: (agentId) => peerTurns.has(agentId),
    now: setup.clock.now,
    newId: () => `job-${++ids}`,
    warn: () => {},
  })
  return { ...setup, tools, peerTurns, changes: () => changes }
}

const mainOrRun = (agentId: string): ScheduleCaller =>
  agentId === "main-1"
    ? { kind: "main", sessionId: "main-1" }
    : agentId === "sep-1"
      ? { kind: "run", sessionId: "sep-1", jobId: "job-1" }
      : { kind: "refused", reason: "Main session only" }

describe("schedule tools", () => {
  const create = {
    action: "create",
    name: "Digest",
    mode: "separate",
    schedule: { kind: "every", interval: "1h" },
    instruction: "Check the feed.",
  }

  it("manages jobs from the Main session and answers with the next runs", async () => {
    const { tools, changes } = toolsSetup(mainOrRun)
    const call = (args: unknown) =>
      tools.call("b1", "tok", { agentId: "main-1", tool: "schedule", args })
    const created = await call(create)
    expect(created.text).toContain('"Digest" (job-1) — separate, every 1h')
    expect(created.data).toMatchObject({
      job: {
        next_runs: [
          "2026-11-23T11:00:00+00:00",
          "2026-11-23T12:00:00+00:00",
          "2026-11-23T13:00:00+00:00",
        ],
      },
    })
    const updated = await call({ action: "update", id: "job-1", enabled: false })
    expect(updated.data).toMatchObject({ job: { enabled: false, next_runs: [] } })
    expect((await call({ action: "list" })).data).toMatchObject({ jobs: [{ id: "job-1" }] })
    await expect(call({ action: "update", id: "nope", name: "x" })).rejects.toThrow('no job "nope"')
    await expect(call({ ...create, schedule: { kind: "every", interval: "1m" } })).rejects.toThrow(
      /5 minutes/,
    )
    await expect(call({ ...create, color: "red" })).rejects.toThrow(/color|Unrecognized/)
    await call({ action: "delete", id: "job-1" })
    expect((await call({ action: "list" })).text).toBe("No jobs.")
    expect(changes()).toBe(3)
  })

  it("sets a separate job's delegate model and shows it in every answer", async () => {
    const { tools } = toolsSetup(mainOrRun)
    const call = (args: unknown) =>
      tools.call("b1", "tok", { agentId: "main-1", tool: "schedule", args })
    const created = await call({ ...create, model: "p/light" })
    expect(created.text).toContain("\n  model: p/light")
    expect(created.data).toMatchObject({ job: { model: "p/light" } })
    const listed = await call({ action: "list" })
    expect(listed.text).toContain("  model: p/light")
    expect(listed.data).toMatchObject({ jobs: [{ model: "p/light" }] })
    const changed = await call({ action: "update", id: "job-1", model: "p/deep@high" })
    expect(changed.data).toMatchObject({ job: { model: "p/deep@high" } })
    await expect(call({ ...create, model: "p/other" })).rejects.toThrow(
      'model: "p/other" is not one of your delegate models: p/light, p/deep@high, profile-default',
    )
    await expect(call({ ...create, mode: "main", model: "p/light" })).rejects.toThrow(
      /only a separate job/,
    )
    await expect(call({ action: "update", id: "job-1", mode: "main" })).rejects.toThrow(
      /only a separate job/,
    )
    await expect(call({ action: "update", id: "job-1", model: 3 })).rejects.toThrow(/model/)
    const main = await call({ action: "update", id: "job-1", mode: "main", model: null })
    expect(main.data).toMatchObject({ job: { mode: "main" } })
    expect(main.data).not.toHaveProperty("job.model")
    expect(main.text).not.toContain("model:")
  })

  it("answers every action with lossless JSON data", async () => {
    const { tools } = toolsSetup(mainOrRun)
    const call = async (args: unknown) => {
      const response = await tools.call("b1", "tok", { agentId: "main-1", tool: "schedule", args })
      expectLosslessJson(response.data)
      return response
    }
    await call(create)
    await call({ ...create, model: "p/light", check: { command: "test -f flag" } })
    await call({ action: "update", id: "job-1", enabled: false })
    await call({ action: "update", id: "job-2", model: null, check: null })
    await call({ action: "list" })
    await call({ action: "delete", id: "job-2" })
  })

  it("tells a bot without delegate models to omit model", async () => {
    const setup = toolsSetup(mainOrRun)
    await setup.modelStore.configure("b1", { delegates: [] })
    await expect(
      setup.tools.call("b1", "tok", {
        agentId: "main-1",
        tool: "schedule",
        args: { ...create, model: "p/light" },
      }),
    ).rejects.toThrow("model: this bot has no delegate models, so omit model")
  })

  it("keeps a bot to 20 jobs", async () => {
    const { tools } = toolsSetup(mainOrRun)
    const call = (args: unknown) =>
      tools.call("b1", "tok", { agentId: "main-1", tool: "schedule", args })
    for (let index = 0; index < 20; index += 1) await call(create)
    await expect(call(create)).rejects.toThrow(/already has 20 jobs/)
  })

  it("starts a run on request and refuses one while it runs", async () => {
    const { tools, notices } = toolsSetup(mainOrRun)
    const call = (args: unknown) =>
      tools.call("b1", "tok", { agentId: "main-1", tool: "schedule", args })
    await call(create)
    expect((await call({ action: "run", id: "job-1" })).text).toContain("reaches you later")
    await settle()
    await expect(call({ action: "run", id: "job-1" })).rejects.toThrow(/still running/)
    expect(notices).toEqual([])
  })

  it("lets a separate run's session change only its own job and report once", async () => {
    const setup = toolsSetup(mainOrRun)
    const { tools } = setup
    await tools.call("b1", "tok", { agentId: "main-1", tool: "schedule", args: create })
    const runCall = (tool: "schedule" | "schedule_result", args: unknown) =>
      tools.call("b1", "tok", { agentId: "sep-1", tool, args })
    await expect(runCall("schedule", { action: "list" })).rejects.toThrow(/only update or delete/)
    await expect(runCall("schedule", { action: "update", id: "job-9", name: "x" })).rejects.toThrow(
      /own job/,
    )
    expect((await runCall("schedule", { action: "update", name: "Feed" })).data).toMatchObject({
      job: { id: "job-1", name: "Feed" },
    })
    expect((await runCall("schedule", { action: "update", model: "p/light" })).data).toMatchObject({
      job: { id: "job-1", model: "p/light" },
    })
    const target = setup.store.job("job-1")
    if (target === undefined) throw new Error("job missing")
    const done = setup.runner.start(target, "schedule", NOW)
    await settle()
    await expect(runCall("schedule_result", { outcome: "report" })).rejects.toThrow(/report/)
    await runCall("schedule_result", { outcome: "report", report: "News" })
    await expect(runCall("schedule_result", { outcome: "nothing" })).rejects.toThrow(/already/)
    setup.runner.sessionEvent("sep-1", turnEnd({ kind: "completed" }))
    expect((await done).state).toBe("reported")
    await expect(
      tools.call("b1", "tok", {
        agentId: "main-1",
        tool: "schedule_result",
        args: { outcome: "nothing" },
      }),
    ).rejects.toThrow(/separate run/)
  })

  it("shows each tool only to the sessions that may use it", async () => {
    const { tools } = toolsSetup(mainOrRun)
    expect(tools.available("b1", "tok", "main-1", "schedule")).toBe(true)
    expect(tools.available("b1", "tok", "main-1", "schedule_result")).toBe(false)
    expect(tools.available("b1", "tok", "sep-1", "schedule_result")).toBe(true)
    expect(tools.available("b1", "tok", "other", "schedule")).toBe(false)
    expect(tools.available("b1", "old", "main-1", "schedule")).toBe(false)
    await expect(
      tools.call("b1", "tok", { agentId: "other", tool: "schedule", args: { action: "list" } }),
    ).rejects.toThrow("Main session only")
  })
})

describe("schedule row", () => {
  it("registers both tools behind their availability and passes calls with its token", async () => {
    const calls: string[] = []
    const registered = new Map<
      string,
      {
        definition: {
          description: string
          parameters: Record<string, unknown>
          execute(args: unknown, exec: unknown): Promise<unknown>
        }
        when: (context: { agent: { id: string } }) => boolean
      }
    >()
    const bot = {
      [SCHEDULE_TOOL_AVAILABLE]: (_b: string, _t: string, agentId: string, tool: string) =>
        agentId === "main-1" && tool === "schedule",
      [CALL_SCHEDULE_TOOL]: async (botId: string, token: string, request: { tool: string }) => {
        calls.push(`${botId} ${token} ${request.tool}`)
        return { text: "done", data: null }
      },
    }
    const disposers: (() => void)[] = []
    const ctx = {
      get: () => bot,
      tools: {
        register(
          definition: {
            name: string
            description: string
            parameters: Record<string, unknown>
            execute(args: unknown, exec: unknown): Promise<unknown>
          },
          options: { when: (context: { agent: { id: string } }) => boolean },
        ) {
          registered.set(definition.name, { definition, when: options.when })
          return () => registered.delete(definition.name)
        },
      },
      effect(setup: () => () => void) {
        disposers.push(setup())
      },
    }
    new BotScheduleTools(ctx as unknown as Context, { botId: "b1", token: "tok" })
    expect([...registered.keys()]).toEqual(["schedule", "schedule_result"])
    expect(registered.get("schedule")?.when({ agent: { id: "main-1" } })).toBe(true)
    expect(registered.get("schedule_result")?.when({ agent: { id: "main-1" } })).toBe(false)
    expect(registered.get("schedule")?.definition.description).toContain(MODE_RULE)
    expect(SCHEDULE_DESCRIPTION).toContain("use a background command instead of a schedule")
    expect(SCHEDULE_DESCRIPTION).toContain("delegate models")
    expect(registered.get("schedule")?.definition.parameters).toMatchObject({
      properties: {
        model: { oneOf: [{ type: "string" }, { type: "null" }] },
        check: { oneOf: [{ type: "object" }, { type: "null" }] },
      },
    })
    const result = await registered
      .get("schedule")
      ?.definition.execute({ action: "list" }, { agent: { id: "main-1" } })
    expect(result).toEqual({ text: "done", data: null })
    expect(calls).toEqual(["b1 tok schedule"])
    for (const dispose of disposers) dispose()
    expect(registered.size).toBe(0)
  })
})

describe("schedule check", () => {
  const subprocess = (exitCode: number | null, abort?: () => void) => ({
    spawn(spec: { argv: readonly string[]; cwd: string }) {
      abort?.()
      return {
        stdin: undefined,
        collected: {
          stdout: {
            readFrom: () => ({ text: `${spec.argv.join(" ")} in ${spec.cwd}\n`, lossy: true }),
          },
          stderr: { readFrom: () => ({ text: " warn \n" }) },
        },
        done: Promise.resolve({ exitCode, signal: null }),
        terminate: () => {},
      }
    },
  })

  it("runs bash -c in the bot's workspace, and tells a time-out", async () => {
    const check = { command: "ls", timeoutSeconds: 5 }
    const run = createCheckRunner({
      environmentOf: (botId) =>
        botId === "b1"
          ? { subprocess: subprocess(0), workspace: "/home/bot/workspace" }
          : undefined,
      deadline: () => new AbortController().signal,
    })
    expect(await run("b1", check)).toEqual({
      kind: "exited",
      exitCode: 0,
      signal: null,
      stdout: { text: "bash -c ls in /home/bot/workspace", truncated: true },
      stderr: "warn",
    })
    await expect(run("b2", check)).rejects.toThrow(/not ready/)
    const controller = new AbortController()
    const slow = createCheckRunner({
      environmentOf: () => ({
        subprocess: subprocess(null, () => controller.abort()),
        workspace: "/w",
      }),
      deadline: () => controller.signal,
    })
    expect(await slow("b1", check)).toEqual({ kind: "timed-out", stderr: "warn" })
  })
})
