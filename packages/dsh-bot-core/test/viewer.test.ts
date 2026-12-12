import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import { BotFileError } from "../src/client/file-failure"
import type { BotFilesClient } from "../src/client/files"
import { MarkdownView } from "../src/client/files/MarkdownView"
import { clampWidth, MIN_WIDTH } from "../src/client/files/panel-width"
import {
  extendPreview,
  LINE_CONTEXT,
  lineWindowStart,
  loadPreview,
  MAX_IMAGE_BYTES,
  PAGE_LINES,
  previewKind,
  rendersMarkdown,
  type TextPreview,
} from "../src/client/files/preview"
import { searchMatches } from "../src/client/files/search-model"
import { ancestorsOf } from "../src/client/files/tree-model"
import { inlineNodes, MARKDOWN_RENDER_LIMIT, markdownNodes, safeHref } from "../src/client/markdown"
import { createViewer } from "../src/client/viewer"
import { workspaceCard } from "../src/host/managed/approval-texts"
import type { BotFileText } from "../src/shared/files"

function client(overrides: Partial<BotFilesClient>): BotFilesClient {
  const refuse = () =>
    Promise.reject(new BotFileError({ kind: "connection", message: "not faked" }))
  return {
    stat: refuse,
    read: refuse,
    readBytes: refuse,
    list: refuse,
    search: refuse,
    ...overrides,
  }
}

const page = (offset: number, lines: string[], eof: boolean): BotFileText => ({
  absolutePath: "/home/bot/workspace/a.ts",
  version: "v",
  offset,
  text: lines.join("\n"),
  lines: lines.length,
  eof,
})

const signal = () => new AbortController().signal

describe("the viewer state", () => {
  it("opens files with a new serial each time and refreshes only a file", () => {
    const viewer = createViewer()
    viewer.openFile("s1", "a.ts", 3)
    const first = viewer.of("s1").content
    expect(first).toMatchObject({ kind: "file", path: "a.ts", line: 3 })
    viewer.refresh("s1")
    const refreshed = viewer.of("s1").content
    expect(refreshed).toMatchObject({ kind: "file", path: "a.ts", line: 3 })
    expect(
      refreshed.kind === "file" && first.kind === "file" && refreshed.serial > first.serial,
    ).toBe(true)
    viewer.browse("s1")
    const browsing = viewer.getSnapshot()
    viewer.refresh("s1")
    expect(viewer.getSnapshot()).toBe(browsing)
  })

  it("toggles, closes, notifies and forgets per session", () => {
    const viewer = createViewer()
    const listener = vi.fn()
    viewer.subscribe(listener)
    viewer.toggle("s1")
    expect(viewer.of("s1")).toEqual({ open: true, content: { kind: "browse" } })
    viewer.close("s1")
    viewer.close("s1")
    expect(viewer.of("s1").open).toBe(false)
    viewer.notify("s2", "files.refused", { name: "x" })
    expect(viewer.getSnapshot().notices.s2).toMatchObject({
      key: "files.refused",
      params: { name: "x" },
    })
    viewer.dismiss("s2")
    expect(viewer.getSnapshot().notices.s2).toBeUndefined()
    const before = listener.mock.calls.length
    viewer.forget(() => true)
    expect(listener.mock.calls.length).toBe(before)
    viewer.forget((id) => id !== "s1")
    expect(viewer.getSnapshot().sessions.s1).toBeUndefined()
  })
})

describe("previews", () => {
  it("classifies by name and starts a little above a requested line", () => {
    expect(previewKind("a/b.PNG")).toBe("image")
    expect(previewKind("README.md")).toBe("markdown")
    expect(previewKind(".env")).toBe("text")
    expect(previewKind("Makefile")).toBe("text")
    expect(lineWindowStart(undefined)).toBe(1)
    expect(lineWindowStart(10)).toBe(1)
    expect(lineWindowStart(400)).toBe(400 - LINE_CONTEXT)
  })

  it("loads text from the line window and pages before and after it", async () => {
    const read = vi.fn(
      async (_s: string, _p: string, range?: { offset?: number; limit?: number }) => {
        const offset = range?.offset ?? 1
        const limit = range?.limit ?? PAGE_LINES
        const lines = Array.from({ length: limit }, (_, i) => `line ${offset + i}`)
        return page(offset, lines, offset + limit > 3000)
      },
    )
    const files = client({ read })
    const aborts = signal()
    const preview = await loadPreview(
      files,
      "b1",
      { path: "a.ts", line: 1500, revision: 1 },
      aborts,
    )
    expect(preview).toMatchObject({
      kind: "text",
      start: 1460,
      line: 1500,
      markdown: false,
      eof: false,
    })
    expect(read).toHaveBeenCalledWith("b1", "a.ts", { offset: 1460, limit: PAGE_LINES }, aborts)
    if (preview.kind !== "text") throw new Error("text expected")
    const before = await extendPreview(files, "b1", "a.ts", preview, "before", signal())
    expect(before.start).toBe(460)
    expect(before.lines[0]).toBe("line 460")
    expect(before.lines).toHaveLength(2000)
    const after = await extendPreview(files, "b1", "a.ts", before, "after", signal())
    expect(after.lines.at(-1)).toBe(`line ${460 + 3000 - 1}`)
    expect(after.eof).toBe(true)
  })

  it("previews an image as a data URL and refuses an oversized one before reading it", async () => {
    const readBytes = vi.fn(async () => ({
      absolutePath: "/w/p.png",
      version: "v",
      offset: 0,
      base64: "AAAA",
      eof: true,
    }))
    const small = client({
      stat: async () => ({ absolutePath: "/w/p.png", version: "v", bytes: 3 }),
      readBytes,
    })
    await expect(
      loadPreview(small, "b1", { path: "p.png", revision: 1 }, signal()),
    ).resolves.toEqual({
      kind: "image",
      absolutePath: "/w/p.png",
      src: "data:image/png;base64,AAAA",
    })
    const unsized = client({
      stat: async () => ({ absolutePath: "/w/p.png", version: "v" }),
      readBytes,
    })
    await expect(
      loadPreview(unsized, "b1", { path: "p.png", revision: 1 }, signal()),
    ).resolves.toMatchObject({ kind: "image" })
    const big = client({
      stat: async () => ({ absolutePath: "/w/p.png", version: "v", bytes: MAX_IMAGE_BYTES + 1 }),
      readBytes,
    })
    await expect(loadPreview(big, "b1", { path: "p.png", revision: 1 }, signal())).resolves.toEqual(
      {
        kind: "oversized",
        absolutePath: "/w/p.png",
        bytes: MAX_IMAGE_BYTES + 1,
        limit: MAX_IMAGE_BYTES,
      },
    )
    expect(readBytes).toHaveBeenCalledTimes(2)
  })

  it("passes the client's failure through", async () => {
    const failure = new BotFileError({ kind: "host", code: "bot-file/not-text", message: "x" })
    const binary = client({ read: () => Promise.reject(failure) })
    await expect(loadPreview(binary, "b1", { path: "a.bin", revision: 1 }, signal())).rejects.toBe(
      failure,
    )
  })

  it("renders markdown only for a whole file under the cap", () => {
    const text = (overrides: Partial<TextPreview>): TextPreview => ({
      kind: "text",
      absolutePath: "/a.md",
      markdown: true,
      start: 1,
      lines: ["# a"],
      eof: true,
      ...overrides,
    })
    expect(rendersMarkdown(text({}))).toBe(true)
    expect(rendersMarkdown(text({ markdown: false }))).toBe(false)
    expect(rendersMarkdown(text({ start: 2 }))).toBe(false)
    expect(rendersMarkdown(text({ eof: false }))).toBe(false)
    expect(rendersMarkdown(text({ lines: ["x".repeat(MARKDOWN_RENDER_LIMIT)] }))).toBe(false)
  })
})

describe("tree rows", () => {
  it("draws search matches as an expanded tree", () => {
    expect(ancestorsOf("a/b/c.ts")).toEqual(["a", "a/b"])
    expect(
      searchMatches({
        matches: [
          { path: "a", type: "directory" },
          { path: "a/b/c.ts", type: "file" },
        ],
        truncated: false,
        incomplete: true,
      }),
    ).toEqual({
      entries: [
        { path: "a", name: "a", meta: { kind: "directory" } },
        { path: "a/b/c.ts", name: "c.ts", meta: { kind: "file" } },
      ],
      expanded: ["a", "a/b"],
      truncated: true,
    })
  })

  it("keeps the panel width between the minimum and 70% of the shell", () => {
    expect(clampWidth(100, 1000)).toBe(MIN_WIDTH)
    expect(clampWidth(900, 1000)).toBe(700)
    expect(clampWidth(450.4, 1000)).toBe(450)
  })
})

describe("markdown", () => {
  it("reads blocks", () => {
    expect(
      markdownNodes(
        "# Title\n\nSome *text*\nwrapped.\n\n- a\n- b\n  more\n\n```ts\nconst x = 1\n```\n> quote\n\n---\n1. one",
      ),
    ).toEqual([
      { kind: "heading", level: 1, children: [{ kind: "text", text: "Title" }] },
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "Some " },
          { kind: "em", children: [{ kind: "text", text: "text" }] },
          { kind: "text", text: "\nwrapped." },
        ],
      },
      {
        kind: "list",
        ordered: false,
        items: [[{ kind: "text", text: "a" }], [{ kind: "text", text: "b\nmore" }]],
      },
      { kind: "code", language: "ts", text: "const x = 1" },
      {
        kind: "quote",
        blocks: [{ kind: "paragraph", children: [{ kind: "text", text: "quote" }] }],
      },
      { kind: "rule" },
      {
        kind: "list",
        ordered: true,
        items: [[{ kind: "text", text: "one" }]],
      },
    ])
  })

  it("resolves reference links and keeps their definitions out of the tree", () => {
    expect(markdownNodes("[a]: https://x.y\n\nsee [a]")).toEqual([
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "see " },
          { kind: "link", href: "https://x.y", children: [{ kind: "text", text: "a" }] },
        ],
      },
    ])
  })

  it("draws tight lists without paragraphs and loose lists with them", () => {
    expect(renderToStaticMarkup(createElement(MarkdownView, { source: "- a\n- b" }))).toBe(
      "<ul><li>a</li><li>b</li></ul>",
    )
    expect(renderToStaticMarkup(createElement(MarkdownView, { source: "- a\n\n- b" }))).toBe(
      "<ul><li><p>a</p></li><li><p>b</p></li></ul>",
    )
  })

  it("reads a GFM table with its columns, cells and inline marks", () => {
    expect(
      markdownNodes(
        "| Name | Note | Code |\n|:-----|-----:|:----:|\n| **bold** | a \\| b | `x` |\n| [link](https://e.f) | 2 |\n| 3 | 4 | 5 | extra |",
      ),
    ).toEqual([
      {
        kind: "table",
        align: ["left", "right", "center"],
        head: [
          [{ kind: "text", text: "Name" }],
          [{ kind: "text", text: "Note" }],
          [{ kind: "text", text: "Code" }],
        ],
        rows: [
          [
            [{ kind: "strong", children: [{ kind: "text", text: "bold" }] }],
            [{ kind: "text", text: "a | b" }],
            [{ kind: "inlineCode", text: "x" }],
          ],
          [
            [
              {
                kind: "link",
                href: "https://e.f",
                children: [{ kind: "text", text: "link" }],
              },
            ],
            [{ kind: "text", text: "2" }],
            [],
          ],
          [
            [{ kind: "text", text: "3" }],
            [{ kind: "text", text: "4" }],
            [{ kind: "text", text: "5" }],
          ],
        ],
      },
    ])
    expect(markdownNodes("before\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n# after")).toEqual([
      { kind: "paragraph", children: [{ kind: "text", text: "before" }] },
      {
        kind: "table",
        align: [undefined, undefined],
        head: [[{ kind: "text", text: "a" }], [{ kind: "text", text: "b" }]],
        rows: [[[{ kind: "text", text: "1" }], [{ kind: "text", text: "2" }]]],
      },
      { kind: "heading", level: 1, children: [{ kind: "text", text: "after" }] },
    ])
  })

  it("draws a table as a table, with its alignments and inline marks", () => {
    const html = renderToStaticMarkup(
      createElement(MarkdownView, {
        source:
          "| **a** | b |\n|:---|--:|\n| c | d |\n\n| x \\| y |\n| --- |\n| [z](https://e.f) |",
      }),
    )
    expect((html.match(/class="dshb-md-table"/g) ?? []).length).toBe(2)
    expect(html).toContain("<table><thead><tr>")
    expect(html).toContain('<th style="text-align:left"><strong>a</strong></th>')
    expect(html).toContain('<th style="text-align:right">b</th>')
    expect(html).toContain("</tr></thead><tbody><tr>")
    expect(html).toContain('<td style="text-align:left">c</td>')
    expect(html).toContain('<td style="text-align:right">d</td>')
    expect(html).toContain("</tr></tbody></table></div>")
    expect(html).toContain("<th>x | y</th>")
    expect(html).toContain('<a href="https://e.f" target="_blank" rel="noopener noreferrer">z</a>')
  })

  it("keeps links to http(s) and mailto only, and never emits raw HTML", () => {
    expect(safeHref("https://x.y/")).toBe("https://x.y/")
    expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c")
    expect(safeHref("javascript:alert(1)")).toBeUndefined()
    expect(safeHref("/relative")).toBeUndefined()
    expect(inlineNodes("[ok](https://a.b) [bad](javascript:x) `code` **b**")).toEqual([
      { kind: "link", href: "https://a.b", children: [{ kind: "text", text: "ok" }] },
      { kind: "text", text: " [bad](javascript:x) " },
      { kind: "inlineCode", text: "code" },
      { kind: "text", text: " " },
      { kind: "strong", children: [{ kind: "text", text: "b" }] },
    ])
    expect(inlineNodes("see ftp://x")).toEqual([
      { kind: "text", text: "see " },
      { kind: "link", children: [{ kind: "text", text: "ftp://x" }] },
    ])
    const html = renderToStaticMarkup(
      createElement(MarkdownView, {
        source: "<img src=x onerror=alert(1)> [x](javascript:y) [y](https://e.f)",
      }),
    )
    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img")
    expect(html).not.toContain('href="javascript:')
    expect((html.match(/<a /g) ?? []).length).toBe(1)
    expect(html).toContain('<a href="https://e.f" target="_blank" rel="noopener noreferrer">y</a>')
  })

  it("keeps an image to http(s) and needs alt text", () => {
    expect(inlineNodes('![alt](https://x.y/i.png "t")')).toEqual([
      { kind: "image", src: "https://x.y/i.png", alt: "alt", title: "t" },
    ])
    expect(inlineNodes("![alt](/local.png)")).toEqual([{ kind: "image", alt: "alt" }])
    expect(inlineNodes("![alt](javascript:x)")).toEqual([
      { kind: "text", text: "![alt](javascript:x)" },
    ])
    const html = renderToStaticMarkup(
      createElement(MarkdownView, { source: "![alt](https://x.y/i.png)" }),
    )
    expect(html).toContain('<p><img src="https://x.y/i.png" alt="alt"/></p>')
    expect(html).toContain('<link rel="preload" as="image" href="https://x.y/i.png"/>')
    const unsafe = renderToStaticMarkup(
      createElement(MarkdownView, { source: "![alt](/local.png)" }),
    )
    expect(unsafe).not.toContain("<img")
    expect(unsafe).toContain("alt")
  })

  it("keeps a single newline soft unless chat breaks are asked for", () => {
    expect(markdownNodes("a\nb")).toEqual([
      { kind: "paragraph", children: [{ kind: "text", text: "a\nb" }] },
    ])
    expect(markdownNodes("a\nb\nc", { breaks: true })).toEqual([
      {
        kind: "paragraph",
        children: [
          { kind: "text", text: "a" },
          { kind: "break" },
          { kind: "text", text: "b" },
          { kind: "break" },
          { kind: "text", text: "c" },
        ],
      },
    ])
    expect(inlineNodes("a\nb")).toEqual([{ kind: "text", text: "a\nb" }])
    expect(inlineNodes("a\nb", { breaks: true })).toEqual([
      { kind: "text", text: "a" },
      { kind: "break" },
      { kind: "text", text: "b" },
    ])
  })

  it("draws a single newline as a line break only with breaks on", () => {
    expect(renderToStaticMarkup(createElement(MarkdownView, { source: "a\nb" }))).toBe(
      "<p>a\nb</p>",
    )
    expect(
      renderToStaticMarkup(createElement(MarkdownView, { source: "a\nb", breaks: true })),
    ).toBe("<p>a<br/>b</p>")
  })

  it("reads strikethrough, hard breaks and inline code", () => {
    expect(inlineNodes("~~gone~~")).toEqual([
      { kind: "strike", children: [{ kind: "text", text: "gone" }] },
    ])
    expect(inlineNodes("a  \nb")).toEqual([
      { kind: "text", text: "a" },
      { kind: "break" },
      { kind: "text", text: "b" },
    ])
    const html = renderToStaticMarkup(createElement(MarkdownView, { source: "~~gone~~" }))
    expect(html).toContain("<s>gone</s>")
  })

  it("parses and draws a full document and pathological input in linear time", () => {
    const size = MARKDOWN_RENDER_LIMIT
    const section = [
      "## Release notes",
      "",
      "Some **bold**, _emphasis_, ~~strike~~, `code`, and a [link](https://example.com/page).",
      "A soft line",
      "break follows.",
      "",
      "- one",
      "- two",
      "",
      "| Name | Value |",
      "| --- | ---: |",
      "| alpha | 1 |",
      "| beta | 2 |",
      "",
      "```ts",
      "const value = 1",
      "```",
      "",
      "> quoted text",
      "",
    ].join("\n")
    const document = section.repeat(Math.ceil(size / section.length)).slice(0, size / 4)
    const pathological = 32 * 1024
    const inputs = [
      document,
      "*a ".repeat(pathological / 3),
      "[".repeat(pathological),
      "`a".repeat(pathological / 2),
      `# ${" ".repeat(pathological)}x`,
      "- ".repeat(pathological / 2),
      `${"> ".repeat(pathological / 2)}x`,
      `| a | b |\n| --- | --- |\n${"| c | d |\n".repeat(pathological / 16)}`,
    ]
    for (const input of inputs) {
      const started = performance.now()
      renderToStaticMarkup(createElement(MarkdownView, { source: input }))
      expect(performance.now() - started, input.slice(0, 12)).toBeLessThan(1500)
    }
    expect(MARKDOWN_RENDER_LIMIT).toBe(256 * 1024)
  })

  it("keeps unmatched delimiters as text and closes headings", () => {
    expect(inlineNodes("a * b `c [d] (e) _f")).toEqual([
      { kind: "text", text: "a * b `c [d] (e) _f" },
    ])
    expect(inlineNodes("snake_case_name")).toEqual([{ kind: "text", text: "snake_case_name" }])
    expect(
      inlineNodes("See https://github.com/o/r/compare/v1...v2. Or ftp://x, xhttps://y"),
    ).toEqual([
      { kind: "text", text: "See " },
      {
        kind: "link",
        href: "https://github.com/o/r/compare/v1...v2",
        children: [{ kind: "text", text: "https://github.com/o/r/compare/v1...v2" }],
      },
      { kind: "text", text: ". Or " },
      { kind: "link", children: [{ kind: "text", text: "ftp://x" }] },
      { kind: "text", text: ", xhttps://y" },
    ])
    expect(inlineNodes("[https://a.b](https://a.b)")).toEqual([
      { kind: "link", href: "https://a.b", children: [{ kind: "text", text: "https://a.b" }] },
    ])
    expect(inlineNodes("`` a`b ``")).toEqual([{ kind: "inlineCode", text: "a`b" }])
    expect(markdownNodes("## Title ##")).toEqual([
      { kind: "heading", level: 2, children: [{ kind: "text", text: "Title" }] },
    ])
    expect(markdownNodes("#hashtag")[0]?.kind).toBe("paragraph")
  })

  it("reads a backslash before ASCII punctuation as that character, as CommonMark does", () => {
    expect(inlineNodes("ask\\_user\\_question")).toEqual([
      { kind: "text", text: "ask_user_question" },
    ])
    expect(inlineNodes("\\*not em\\* \\[x\\](y) \\`c\\` \\<b\\> \\~ \\| \\# \\\\")).toEqual([
      { kind: "text", text: "*not em* [x](y) `c` <b> ~ | # \\" },
    ])
    expect(inlineNodes("\\\\*em*")).toEqual([
      { kind: "text", text: "\\" },
      { kind: "em", children: [{ kind: "text", text: "em" }] },
    ])
    expect(inlineNodes("*a \\* b* **c\\*\\***")).toEqual([
      { kind: "em", children: [{ kind: "text", text: "a * b" }] },
      { kind: "text", text: " " },
      { kind: "strong", children: [{ kind: "text", text: "c**" }] },
    ])
    expect(inlineNodes("[a\\]b](https://x.y/\\_z)")).toEqual([
      { kind: "link", href: "https://x.y/_z", children: [{ kind: "text", text: "a]b" }] },
    ])
    expect(inlineNodes("\\<https://x.y\\>")).toEqual([
      { kind: "text", text: "<" },
      { kind: "link", href: "https://x.y", children: [{ kind: "text", text: "https://x.y" }] },
      { kind: "text", text: ">" },
    ])
  })

  it("keeps a backslash that does not stand before ASCII punctuation, and inside code", () => {
    expect(inlineNodes("C:\\Users\\me \\é a\\ b")).toEqual([
      { kind: "text", text: "C:\\Users\\me \\é a\\ b" },
    ])
    expect(inlineNodes("`a\\_b` \\`x`")).toEqual([
      { kind: "inlineCode", text: "a\\_b" },
      { kind: "text", text: " `x`" },
    ])
    expect(markdownNodes("\\- not a list\n\\# not a heading")).toEqual([
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "- not a list\n# not a heading" }],
      },
    ])
  })

  it("shows what others wrote on a Workspace approval card as written", () => {
    const card = workspaceCard({
      bot: "Aria",
      workspace: "Lab",
      session: { sessionId: "s_1", label: "fix [ui]" },
      action: {
        kind: "send",
        message: "use ask_user_question, *not* `code` or C:\\dir\\",
        mode: "steer",
      },
      outsiders: [{ kind: "notice", notice: "event", summary: "**Urgent** [click](x)" }],
    })
    expect(markdownNodes(card.detail.en)).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          [
            { kind: "strong", children: [{ kind: "text", text: "Operation" }] },
            { kind: "text", text: ": Send a message into its running turn" },
          ],
          [
            { kind: "strong", children: [{ kind: "text", text: "Session" }] },
            { kind: "text", text: ': "fix [ui]" (s_1)' },
          ],
          [
            { kind: "strong", children: [{ kind: "text", text: "Message" }] },
            {
              kind: "text",
              text: ": use ask_user_question, *not* `code` or C:\\dir\\",
            },
          ],
        ],
      },
      {
        kind: "paragraph",
        children: [
          {
            kind: "strong",
            children: [{ kind: "text", text: "This turn took in messages not from you:" }],
          },
        ],
      },
      {
        kind: "list",
        ordered: false,
        items: [[{ kind: "text", text: "Connector event: **Urgent** [click](x)" }]],
      },
    ])
  })

  it("draws other cards' details as before", () => {
    expect(
      markdownNodes("- **Model**: deepseek-chat → deepseek_v3_chat\n\nReason: the owner asked"),
    ).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          [
            { kind: "strong", children: [{ kind: "text", text: "Model" }] },
            { kind: "text", text: ": deepseek-chat → deepseek_v3_chat" },
          ],
        ],
      },
      { kind: "paragraph", children: [{ kind: "text", text: "Reason: the owner asked" }] },
    ])
    expect(markdownNodes("理由: snake_case を直す\n版: 3")).toEqual([
      {
        kind: "paragraph",
        children: [{ kind: "text", text: "理由: snake_case を直す\n版: 3" }],
      },
    ])
  })
})
