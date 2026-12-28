import { describe, expect, it } from "vitest"
import type { EnvironmentStatus } from "../src/host/environment"
import { presetAvailability } from "../src/host/preset/availability"
import type { BotPresetState } from "../src/shared/preset"

const REGISTRATION = {
  revision: "revision",
  hostTools: [],
  toolExecution: "native" as const,
  revisionToken: "token",
}

function availabilityOf(options: {
  readonly registered?: boolean
  readonly state?: BotPresetState
  readonly status?: EnvironmentStatus
  readonly ensuring?: boolean
}) {
  return presetAvailability(
    {
      registration: () => (options.registered === true ? REGISTRATION : undefined),
      state: () => options.state,
      environment: {
        status: () => options.status ?? { ready: true },
        ensuring: () => options.ensuring === true,
      },
    },
    "a",
  )
}

describe("preset availability for delivery", () => {
  it("is ready when the preset is registered", () => {
    expect(
      availabilityOf({
        registered: true,
        state: { id: "bot-a", ready: true, template: "default" },
      }),
    ).toEqual({ kind: "ready" })
  })

  it("is ready when there is no bot state to refuse", () => {
    expect(availabilityOf({})).toEqual({ kind: "ready" })
  })

  it("lets a legacy Main deliver without the bot preset", () => {
    expect(
      availabilityOf({
        state: {
          id: "bot-a",
          ready: false,
          template: "default",
          problem: "the bot's environment is being prepared",
          pending: true,
          legacyMain: true,
        },
        status: { ready: false, problem: "the bot's environment is being prepared", pending: true },
        ensuring: true,
      }),
    ).toEqual({ kind: "ready" })
  })

  it("says the VM is updating while the environment is being prepared", () => {
    const problem = "the bot's environment is being prepared"
    expect(
      availabilityOf({
        state: { id: "bot-a", ready: false, template: "default", problem, pending: true },
        status: { ready: false, problem, pending: true },
        ensuring: true,
      }),
    ).toEqual({ kind: "updating" })
  })

  it("shows the environment problem when preparation failed", () => {
    const problem = "the bot's environment could not be prepared: VM unreachable"
    expect(
      availabilityOf({
        state: { id: "bot-a", ready: false, template: "default", problem },
        status: { ready: false, problem },
      }),
    ).toEqual({ kind: "unavailable", problem })
  })

  it("shows a template problem instead of the VM text", () => {
    const problem = 'template "helper" is not registered'
    expect(
      availabilityOf({
        state: { id: "bot-a", ready: false, template: "helper", problem, pending: true },
        status: { ready: true },
      }),
    ).toEqual({ kind: "unavailable", problem })
  })

  it("shows a missing environment instead of the VM text", () => {
    const problem = "no bot environment is registered (bots run only inside one)"
    expect(
      availabilityOf({
        state: { id: "bot-a", ready: false, template: "default", problem, pending: true },
        status: { ready: false, problem, pending: true },
      }),
    ).toEqual({ kind: "unavailable", problem })
  })

  it("refuses while a changed preset is being re-registered", () => {
    expect(
      availabilityOf({
        state: { id: "bot-a", ready: true, template: "default" },
        status: { ready: true },
      }),
    ).toEqual({ kind: "unavailable", problem: "the preset is not registered yet" })
  })

  it("shows the environment problem during re-registration when the environment is not ready", () => {
    const problem = "the bot's environment could not be prepared: VM unreachable"
    expect(
      availabilityOf({
        state: { id: "bot-a", ready: true, template: "default" },
        status: { ready: false, problem },
      }),
    ).toEqual({ kind: "unavailable", problem })
  })
})
