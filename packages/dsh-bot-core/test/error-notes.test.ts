import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it } from "vitest"
import type { VmHostClient } from "../src/client/vm-host/client"
import { ImageGroup } from "../src/client/vm-host/ImageGroup"
import { PreflightGroup } from "../src/client/vm-host/PreflightGroup"
import { t } from "./support/client"

const labelsOf = (markup: string) =>
  [...markup.matchAll(/<span class="dshb-ui-row-label">(.*?)<\/span>/g)].map(([, text]) => text)

describe("an error without a label", () => {
  it("is an alert note when the preflight check did not run", () => {
    const markup = renderToStaticMarkup(
      createElement(PreflightGroup, {
        t,
        inspection: { status: "failed", message: "boom" },
        onAgain() {},
      }),
    )
    expect(markup).toContain(
      '<p class="dshb-ui-note-text" data-tone="danger" role="alert">preflight.failed(boom)</p>',
    )
    expect(labelsOf(markup).join(" ")).not.toContain("boom")
  })

  it("is an alert note when the base image failed, the fix under a short label", () => {
    const markup = renderToStaticMarkup(
      createElement(ImageGroup, {
        t,
        image: {
          alias: "dsh-bot",
          managed: true,
          status: {
            kind: "failed",
            step: "download",
            problem: { code: "disk-space", message: "The disk is full", fix: "df -h" },
            at: 0,
          },
        },
        host: {} as VmHostClient,
        onFailure() {},
      }),
    )
    expect(markup).toContain(
      '<p class="dshb-ui-note-text" data-tone="danger" role="alert">The disk is full</p>',
    )
    expect(labelsOf(markup)).toContain("image.fix")
    expect(labelsOf(markup).join(" ")).not.toContain("The disk is full")
    expect(markup).toContain("df -h")
  })
})
