import type { Layout } from "./layout"

export interface CharacterKey {
  readonly code: string
  readonly shift: boolean
}

const CACHE = new WeakMap<Layout, ReadonlyMap<string, CharacterKey>>()

function build(layout: Layout): ReadonlyMap<string, CharacterKey> {
  const candidates = new Map<string, CharacterKey[]>()
  for (const [code, definition] of Object.entries(layout.keys)) {
    if (definition.location === 3) continue
    for (const [key, shift] of [
      [definition.key, false],
      [definition.shiftKey, true],
    ] as const) {
      if (key === undefined || [...key].length !== 1) continue
      const list = candidates.get(key) ?? []
      list.push({ code, shift })
      candidates.set(key, list)
    }
  }
  const result = new Map<string, CharacterKey>()
  for (const [character, list] of candidates) {
    const preferred = layout.preferredCodeForCharacter[character]
    if (list.length === 1) {
      const only = list[0]
      if (only === undefined) continue
      if (preferred !== undefined && preferred !== only.code) {
        throw new Error(
          `the ${layout.id} layout prefers ${preferred} for "${character}", but only ${only.code} makes it`,
        )
      }
      result.set(character, only)
      continue
    }
    const chosen = list.find((candidate) => candidate.code === preferred)
    if (chosen === undefined) {
      throw new Error(
        `the ${layout.id} layout makes "${character}" with more than one key but has no preferred one`,
      )
    }
    result.set(character, chosen)
  }
  for (const [character, code] of Object.entries(layout.preferredCodeForCharacter)) {
    if (result.get(character)?.code !== code) {
      throw new Error(`the ${layout.id} layout does not make "${character}" with ${code}`)
    }
  }
  return result
}

export function characterKeys(layout: Layout): ReadonlyMap<string, CharacterKey> {
  const cached = CACHE.get(layout)
  if (cached !== undefined) return cached
  const built = build(layout)
  CACHE.set(layout, built)
  return built
}
