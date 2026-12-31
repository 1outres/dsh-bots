import type { HumanControl } from "../../handoff"
import { AgentCallError, toScreen } from "../../vm-agent"
import type { AndroidDevice, DeviceInput, InputNote, InputResult } from "../contract"
import type { PicturePoint, PictureSize, ScreenDown, ScreenHolder, ScreenUp } from "./contract"
import type { Interrupter } from "./interrupter"

export type Gate = () => void

export interface TextEntry {
  enter(value: string, gate: Gate): Promise<readonly InputNote[]>
}

export interface PersonDevice extends Interrupter {
  start(): Promise<unknown>
  input(input: DeviceInput, gate: Gate): Promise<unknown>
  readonly text: TextEntry
}

export type SendInput = (input: DeviceInput, gate: Gate) => Promise<InputResult>

export const typedByDevice = (input: SendInput): TextEntry => ({
  async enter(value, gate) {
    const typing = { kind: "type", text: value, how: "field", replace: false } as const
    return (await input(typing, gate)).notes ?? []
  },
})

export function personDevice(
  device: Pick<AndroidDevice, "start" | "input">,
  interrupter: Interrupter,
): PersonDevice {
  const whole = new AbortController().signal
  const input: SendInput = async (what, gate) => {
    gate()
    return device.input(what, whole)
  }
  return {
    interrupt: () => interrupter.interrupt(),
    start: () => device.start(whole),
    input,
    text: typedByDevice(input),
  }
}

export interface PersonSeatDeps {
  readonly botId: string
  readonly control: HumanControl
  readonly device: PersonDevice
  nudge(): void
  tell(item: ScreenDown): void
}

interface Failure {
  readonly code: string
  readonly message: string
}

interface Typing {
  readonly id: number
  cancelled: boolean
}

class Refusal extends Error {
  constructor(readonly code: "not_in_control" | "busy" | "cancelled") {
    super(code)
  }
}

const MAX_WAITING = 8

function failureOf(error: unknown): Failure {
  if (error instanceof Refusal) return { code: error.code, message: error.message }
  const message = (error instanceof Error ? error.message : String(error)).replace(/[{}]/g, "")
  return { code: error instanceof AgentCallError ? error.code : "failed", message }
}

function onScreen({ width, height, screen }: PictureSize, point: PicturePoint) {
  return toScreen({ screen, region: { x: 0, y: 0, ...screen }, model: { width, height } }, point)
}

function inputOf(
  item: Extract<ScreenUp, { type: "tap" | "swipe" | "press" | "key" }>,
): DeviceInput {
  if (item.type === "key") return { kind: "key", keys: [item.key] }
  if (item.type === "press") {
    const { role, label, rect } = item.element
    return {
      kind: "press",
      element: { role, label, rect: [rect.x, rect.y, rect.width, rect.height] },
      expect_screen: item.screen,
    }
  }
  const { picture, durationMs } = item
  const expect_screen = picture.screen
  if (item.type === "swipe") {
    return {
      kind: "swipe",
      from: onScreen(picture, item.from),
      to: onScreen(picture, item.to),
      duration_ms: item.durationMs,
      expect_screen,
    }
  }
  return {
    kind: "tap",
    at: onScreen(picture, item),
    ...(durationMs === null ? {} : { duration_ms: durationMs }),
    expect_screen,
  }
}

export class PersonSeat {
  private readonly viewer = Symbol("viewer")
  private phase: "watching" | "stopping" | "operating" | "returning" = "watching"
  private waiting = 0
  private line: Promise<void> = Promise.resolve()
  private typing: Typing | undefined
  private attempts = 0
  private readonly off: () => void

  constructor(private readonly deps: PersonSeatDeps) {
    this.off = deps.control.subscribe((botId) => {
      if (botId === deps.botId) this.show()
    })
    this.show()
  }

  receive(item: ScreenUp): void {
    switch (item.type) {
      case "take":
        void this.take()
        return
      case "release":
        void this.giveBack("handed-back")
        return
      case "decline":
        this.deps.control.decline(this.deps.botId)
        return
      case "start":
        void this.start()
        return
      case "tap":
      case "swipe":
      case "press":
      case "key":
        void this.touch(item)
        return
      case "text":
        void this.type(item.id, item.value)
        return
      case "cancelText":
        void this.cancel(item.id)
        return
    }
  }

  async leave(): Promise<void> {
    const { control, botId } = this.deps
    this.off()
    control.leave(botId, this.viewer)
    await this.giveBack("viewer-left")
  }

  private get holds(): boolean {
    return this.deps.control.holds(this.deps.botId, this.viewer)
  }

  private readonly gate: Gate = () => {
    if (!this.holds || this.phase !== "operating") throw new Refusal("not_in_control")
  }

  private show(): void {
    const { control, botId, tell } = this.deps
    if (!this.holds) this.phase = "watching"
    else if (this.phase === "watching") {
      void this.settleIn()
      return
    }
    tell({ type: "control", holder: this.holder(), request: control.view(botId).request ?? null })
  }

  private holder(): ScreenHolder {
    switch (this.phase) {
      case "watching":
        return this.deps.control.viewOf(this.deps.botId, this.viewer)
      case "operating":
        return "self"
      case "stopping":
      case "returning":
        return this.phase
    }
  }

  private refuse(failure: Failure): void {
    this.deps.tell({ type: "refused", ...failure })
  }

  private async take(): Promise<void> {
    if (this.holds) return
    this.phase = "stopping"
    this.deps.control.take(this.deps.botId, this.viewer)
    await this.settleIn()
  }

  private async settleIn(): Promise<void> {
    const { control, botId, device, nudge } = this.deps
    this.phase = "stopping"
    this.show()
    this.attempts += 1
    const attempt = this.attempts
    const current = () => this.phase === "stopping" && this.attempts === attempt
    try {
      await device.interrupt()
    } catch (error) {
      if (!current()) return
      control.abandon(botId, this.viewer)
      this.refuse({ code: "take_failed", message: failureOf(error).message })
      return
    }
    if (!current()) return
    this.phase = "operating"
    control.settle(botId, this.viewer)
    this.show()
    nudge()
  }

  private async giveBack(how: "handed-back" | "viewer-left"): Promise<void> {
    const { control, botId, device } = this.deps
    if (!this.holds || this.phase === "returning") return
    if (this.phase === "stopping") {
      control.abandon(botId, this.viewer)
      return
    }
    this.phase = "returning"
    this.show()
    if (this.waiting > 0) {
      try {
        await device.interrupt()
      } catch (error) {
        this.refuse(failureOf(error))
      }
    }
    control.release(botId, this.viewer, how)
  }

  private async start(): Promise<void> {
    try {
      await this.deps.device.start()
    } catch (error) {
      this.refuse(failureOf(error))
    }
    this.deps.nudge()
  }

  private async touch(
    item: Extract<ScreenUp, { type: "tap" | "swipe" | "press" | "key" }>,
  ): Promise<void> {
    try {
      if (this.typing !== undefined) throw new Refusal("busy")
      await this.inLine(() => this.deps.device.input(inputOf(item), this.gate))
    } catch (error) {
      this.refuse(failureOf(error))
    }
  }

  private async type(id: number, value: string): Promise<void> {
    const { device, tell } = this.deps
    const typing: Typing = { id, cancelled: false }
    const gate = () => {
      if (typing.cancelled) throw new Refusal("cancelled")
      this.gate()
    }
    try {
      if (this.typing !== undefined) throw new Refusal("busy")
      this.gate()
      this.typing = typing
      const notes = await this.inLine(() => device.text.enter(value, gate))
      tell({ type: "typed", id, notes })
    } catch (error) {
      tell({ type: "not-typed", id, ...this.textFailure(error, typing) })
    } finally {
      if (this.typing === typing) this.typing = undefined
    }
  }

  private textFailure(error: unknown, typing: Typing): Failure {
    const failure = failureOf(error)
    if (failure.code !== "interrupted") return failure
    return typing.cancelled ? { ...failure, code: "cancelled" } : failure
  }

  private async cancel(id: number): Promise<void> {
    const { typing } = this
    if (typing?.id !== id || typing.cancelled) return
    typing.cancelled = true
    try {
      await this.deps.device.interrupt()
    } catch (error) {
      this.refuse(failureOf(error))
    }
  }

  private async inLine<T>(work: () => Promise<T>): Promise<T> {
    this.gate()
    if (this.waiting >= MAX_WAITING) throw new Refusal("busy")
    this.waiting += 1
    const done = this.line.then(work)
    this.line = done.then(
      () => undefined,
      () => undefined,
    )
    try {
      return await done
    } finally {
      this.waiting -= 1
      this.deps.nudge()
    }
  }
}
