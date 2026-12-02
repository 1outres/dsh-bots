import type { ObservedModelSelection, ObservedPressure, ObservedStats } from "./observed"

export interface SessionContextUse {
  readonly tokens: number
  readonly window?: number
  readonly percent?: number
}

export interface SessionFigures {
  readonly model?: string
  readonly context?: SessionContextUse
  readonly tokensPerSecond?: number
  readonly firstTokenMs?: number
  readonly turns?: number
  readonly steps?: number
  readonly modelMs?: number
  readonly toolMs?: number
}

export interface FigureSources {
  readonly stats?: ObservedStats
  readonly modelSelection?: ObservedModelSelection
  readonly pressure?: ObservedPressure
}

export function contextUseOf(pressure: ObservedPressure): SessionContextUse | undefined {
  const { pressureTokens, contextWindow } = pressure
  if (pressureTokens === undefined) return undefined
  if (contextWindow === undefined || contextWindow <= 0) return { tokens: pressureTokens }
  return {
    tokens: pressureTokens,
    window: contextWindow,
    percent: (pressureTokens / contextWindow) * 100,
  }
}

const modelText = (model: { readonly provider: string; readonly model: string }) =>
  `${model.provider}/${model.model}`

export function figuresOf(sources: FigureSources): SessionFigures {
  const { stats, modelSelection, pressure } = sources
  const lastUsed = modelSelection?.lastUsed
  const context = pressure === undefined ? undefined : contextUseOf(pressure)
  return {
    ...(lastUsed === undefined || lastUsed === null ? {} : { model: modelText(lastUsed) }),
    ...(context === undefined ? {} : { context }),
    ...(stats === undefined
      ? {}
      : {
          ...(stats.decodeMs > 0
            ? { tokensPerSecond: stats.decodeTokens / (stats.decodeMs / 1000) }
            : {}),
          ...(stats.ttftSteps > 0 ? { firstTokenMs: stats.ttftMs / stats.ttftSteps } : {}),
          turns: stats.turns,
          steps: stats.steps,
          modelMs: stats.llmMs,
          toolMs: stats.toolMs,
        }),
  }
}

export function durationText(ms: number): string {
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds} s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
  const minutes = Math.round(seconds / 60)
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

const plural = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`

function contextText(context: SessionContextUse): string {
  if (context.window === undefined || context.percent === undefined) {
    return `context ${context.tokens} tokens`
  }
  return `context ${context.tokens} of ${context.window} tokens (${Math.round(context.percent)}%)`
}

export function figuresText(figures: SessionFigures): string | undefined {
  const parts = [
    ...(figures.model === undefined ? [] : [`model ${figures.model}`]),
    ...(figures.context === undefined ? [] : [contextText(figures.context)]),
    ...(figures.tokensPerSecond === undefined
      ? []
      : [`${figures.tokensPerSecond.toFixed(1)} tok/s`]),
    ...(figures.firstTokenMs === undefined
      ? []
      : [`first token after ${durationText(figures.firstTokenMs)} on average`]),
    ...(figures.turns === undefined || figures.steps === undefined
      ? []
      : [`${plural(figures.turns, "turn", "turns")}, ${plural(figures.steps, "step", "steps")}`]),
    ...(figures.modelMs === undefined || figures.toolMs === undefined
      ? []
      : [`model time ${durationText(figures.modelMs)}, tool time ${durationText(figures.toolMs)}`]),
  ]
  return parts.length === 0 ? undefined : `Figures: ${parts.join("; ")}.`
}
