import { readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { describe, expect, it } from "vitest"
import { BOTS_CSS } from "../src/client/styles"
import { APPROVALS_CSS } from "../src/client/styles-approvals"
import { MAIN_COMPOSER_CSS } from "../src/client/styles-main-composer"
import { MAIN_VIEW_CSS } from "../src/client/styles-main-view"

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

describe("the Main composer's input growth", () => {
  it("sizes the textarea from its content in CSS", () => {
    const input = /\.dshb-mc-input\s*\{([^}]*)\}/.exec(MAIN_COMPOSER_CSS)?.[1] ?? ""
    expect(input).toContain("field-sizing: content")
  })

  it("keeps the scroll area bounded and scrollable", () => {
    const scroll = /\.dshb-mc-scroll\s*\{([^}]*)\}/.exec(MAIN_COMPOSER_CSS)?.[1] ?? ""
    expect(scroll).toContain("max-height")
    expect(scroll).toContain("overflow-y: auto")
    expect(scroll).toContain(
      "min(var(--dsh-composer-text-max-height, 336px), var(--dshb-mc-max-height, 336px))",
    )
  })
})

describe("the Main composer's touch targets", () => {
  it("makes the send, stop and attach targets 44px or more for a coarse pointer", () => {
    expect(MAIN_COMPOSER_CSS).toContain(".dshb-mc-add::after")
    expect(MAIN_COMPOSER_CSS).toMatch(
      /\.dshb-mc-add::after,\s*\.dshb-mc-primary::after,\s*\.dshb-mc-stop::after\s*\{[^}]*inset: -6px;/,
    )
  })

  it("makes the attachment remove target 44px or more without changing its look", () => {
    expect(MAIN_COMPOSER_CSS).toMatch(
      /@media \(pointer: coarse\) \{[\s\S]*\.dshb-mc-chip-remove\s*\{[^}]*width: 44px;[^}]*height: 44px;/,
    )
  })
})

describe("the Main composer's send check", () => {
  it("has a neutral status line for checking a send or a stop", () => {
    expect(MAIN_COMPOSER_CSS).toMatch(
      /\.dshb-mc-status\s*\{[^}]*color: var\(--dsw-alias-label-secondary\)/,
    )
  })
})

describe("the unread marker's styles", () => {
  it("draws the unread line in the business color", () => {
    expect(MAIN_VIEW_CSS).toMatch(
      /\.dshb-mv-unread\s*\{[^}]*color: var\(--dsw-alias-state-business-primary\)/u,
    )
    expect(MAIN_VIEW_CSS).toMatch(
      /\.dshb-mv-unread::before, \.dshb-mv-unread::after\s*\{[^}]*var\(--dsw-alias-state-business-primary\)/u,
    )
  })

  it("draws the unread badge in the business color", () => {
    expect(APPROVALS_CSS).toContain(
      ".dshb-waiting[data-tone='unread'] { background: var(--dsw-alias-state-business-primary); }",
    )
  })
})
