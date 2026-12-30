import type { ConnectorJson } from "@loutres/dsh-connectors/contract"

export type Check<T> = (value: unknown, path: string) => T
export type Checked<C> = C extends Check<infer T> ? T : never

export class AgentResponseError extends Error {
  constructor(agent: string, path: string, problem: string) {
    super(`the ${agent} agent answered something unexpected: ${path} ${problem}`)
    this.name = "AgentResponseError"
  }
}

type Fields = Record<string, Check<unknown>>
type OptionalFields<F extends Fields> = { readonly [K in keyof F]?: Checked<F[K]> }
type RequiredFields<F extends Fields> = { readonly [K in keyof F]: Checked<F[K]> }

export function agentChecks(agent: string) {
  const fail = (path: string, problem: string): never => {
    throw new AgentResponseError(agent, path, problem)
  }

  const text =
    (maxLength: number): Check<string> =>
    (value, path) =>
      typeof value !== "string"
        ? fail(path, "is not text")
        : value.length > maxLength
          ? fail(path, `is longer than ${maxLength} characters`)
          : value

  const matching =
    (pattern: RegExp, maxLength: number): Check<string> =>
    (value, path) => {
      const checked = text(maxLength)(value, path)
      return pattern.test(checked) ? checked : fail(path, "has an invalid format")
    }

  const integer =
    (min: number, max: number): Check<number> =>
    (value, path) =>
      typeof value !== "number" || !Number.isSafeInteger(value)
        ? fail(path, "is not an integer")
        : value < min || value > max
          ? fail(path, `is not from ${min} to ${max}`)
          : value

  const finite: Check<number> = (value, path) =>
    typeof value === "number" && Number.isFinite(value) ? value : fail(path, "is not a number")

  const boolean: Check<boolean> = (value, path) =>
    typeof value === "boolean" ? value : fail(path, "is not true or false")

  const oneOf =
    <const T extends readonly string[]>(options: T): Check<T[number]> =>
    (value, path) =>
      typeof value === "string" && options.includes(value)
        ? (value as T[number])
        : fail(path, `is not one of ${options.join(", ")}`)

  const literal =
    <const T extends string | boolean>(expected: T): Check<T> =>
    (value, path) =>
      value === expected ? expected : fail(path, `is not ${JSON.stringify(expected)}`)

  const nullable =
    <T>(check: Check<T>): Check<T | null> =>
    (value, path) =>
      value === null ? null : check(value, path)

  const list =
    <T>(item: Check<T>, maxItems: number): Check<T[]> =>
    (value, path) => {
      if (!Array.isArray(value)) return fail(path, "is not a list")
      if (value.length > maxItems) return fail(path, `has more than ${maxItems} items`)
      return value.map((entry, index) => item(entry, `${path}[${index}]`))
    }

  const tuple =
    <T>(item: Check<T>, length: number): Check<T[]> =>
    (value, path) => {
      const items = list(item, length)(value, path)
      return items.length === length ? items : fail(path, `does not have ${length} items`)
    }

  const object =
    <R extends Fields, O extends Fields = Record<never, Check<unknown>>>(
      required: R,
      optional?: O,
    ): Check<RequiredFields<R> & OptionalFields<O>> =>
    (value, path) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return fail(path, "is not an object")
      }
      const source = value as Record<string, unknown>
      const out: Record<string, unknown> = {}
      for (const [key, check] of Object.entries(required)) {
        out[key] = check(source[key], `${path}.${key}`)
      }
      for (const [key, check] of Object.entries(optional ?? {})) {
        if (source[key] !== undefined) out[key] = check(source[key], `${path}.${key}`)
      }
      return out as RequiredFields<R> & OptionalFields<O>
    }

  const either =
    <A, B>(first: Check<A>, second: Check<B>): Check<A | B> =>
    (value, path) => {
      try {
        return first(value, path)
      } catch (error) {
        if (!(error instanceof AgentResponseError)) throw error
        return second(value, path)
      }
    }

  const json =
    (maxDepth: number, maxLength: number): Check<ConnectorJson> =>
    (value, path) => {
      const walk = (item: unknown, depth: number): void => {
        if (depth > maxDepth) fail(path, `is nested deeper than ${maxDepth}`)
        if (item === null || typeof item === "string" || typeof item === "boolean") return
        if (typeof item === "number") {
          if (!Number.isFinite(item)) fail(path, "holds a number that is not finite")
          return
        }
        if (Array.isArray(item)) {
          for (const entry of item) walk(entry, depth + 1)
          return
        }
        if (typeof item === "object") {
          for (const entry of Object.values(item)) walk(entry, depth + 1)
          return
        }
        fail(path, "is not JSON")
      }
      walk(value, 0)
      if (JSON.stringify(value).length > maxLength)
        fail(path, `is longer than ${maxLength} characters`)
      return value as ConnectorJson
    }

  return {
    boolean,
    either,
    finite,
    integer,
    json,
    list,
    literal,
    matching,
    nullable,
    object,
    oneOf,
    text,
    tuple,
  }
}
