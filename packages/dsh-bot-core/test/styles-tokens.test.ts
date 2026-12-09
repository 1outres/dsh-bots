import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
import { BOTS_CSS } from "../src/client/styles"
import { MAIN_COMPOSER_CSS } from "../src/client/styles-main-composer"

const THEME_PACKAGE = "@deepseek-ai/dsh-client-ui-theme"

const SET_BY_THE_FRAME = ["--dsw-font-mono"]

const declaration = /(--dsw-[a-z0-9-]+)\s*:/g
const reference = /var\(\s*(--dsw-[a-z0-9-]+)/g

function tokensIn(css: string, pattern: RegExp): Set<string> {
  return new Set([...css.matchAll(pattern)].map((match) => match[1] as string))
}

function themeCss(): string {
  const root = dirname(createRequire(import.meta.url).resolve(`${THEME_PACKAGE}/package.json`))
  const styles = join(root, "src", "styles")
  return readdirSync(styles)
    .filter((name) => name.endsWith(".css"))
    .map((name) => readFileSync(join(styles, name), "utf8"))
    .join("\n")
}

describe("the client CSS only uses --dsw-* tokens that DSH defines", () => {
  const defined = new Set([
    ...tokensIn(themeCss(), declaration),
    ...tokensIn(BOTS_CSS, declaration),
    ...SET_BY_THE_FRAME,
  ])

  it("reads the token list from DSH's theme", () => {
    expect(defined.has("--dsw-alias-state-error-primary")).toBe(true)
    expect(defined.size).toBeGreaterThan(300)
  })

  it("has no reference to a token that does not exist", () => {
    const unknown = [...tokensIn(BOTS_CSS, reference)].filter((token) => !defined.has(token))
    expect(unknown).toEqual([])
  })
})

describe("the Main composer's notice", () => {
  it("is written in the error color, so a refused send stands out", () => {
    const rule = /\.dshb-mc-notice\s*\{([^}]*)\}/.exec(MAIN_COMPOSER_CSS)?.[1] ?? ""
    expect(rule).toContain("color: var(--dsw-alias-state-error-primary)")
  })
})
