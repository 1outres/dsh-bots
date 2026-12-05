import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"
import type { ChatSnapshotView, ChatToolBlock } from "../src/client/dsh/approval"
import { approvalCommandOf, commandOf } from "../src/client/dsh/approval-command"
import type { Select } from "../src/client/dsh/conversation"
import { en, ja } from "../src/client/i18n"
import type { BotCoreRemote, RemoteMount } from "../src/client/remote"
import { APPROVAL_DETAIL_PRIORITY } from "../src/client/slot-priority"
import { foldText } from "../src/client/text-fold"
import type { ClientContext } from "../src/client/types"
import { wireApprovalDetail } from "../src/client/wiring/approval-detail"
import { NAMESPACE } from "../src/client/wiring/plugin"
import { ApprovalDetail } from "../src/client/workspace-connectors/ApprovalDetail"
import {
  ARGUMENT_FOLD,
  approvalArgumentsOf,
  startedCallOf,
  workspaceArgumentsOf,
} from "../src/client/workspace-connectors/approval-call"
import {
  type WorkspaceConnectorToolsState,
  watchWorkspaceConnectorTools,
} from "../src/client/workspace-connectors/tools"
import type { WorkspaceConnectorToolsSnapshot } from "../src/shared/workspace-connectors"
import { translateWith, value } from "./support/client"

interface DshApprovalCommandModule {
  commandOf(call: { callId: string; name: string; argsRaw: string } | undefined): string | undefined
  ApprovalCommand(props: { callId: string; useChat: Select<ChatSnapshotView> }): string | null
}

const DSH_APPROVAL_COMMAND = "@deepseek-ai/dsh-client-ui-chat/src/client/chat/ApprovalCommand.tsx"

const dsh = async () => (await import(DSH_APPROVAL_COMMAND)) as DshApprovalCommandModule

const started = (
  callId: string,
  name: string,
  args: unknown,
  subCalls: readonly ChatToolBlock[] = [],
): ChatToolBlock => ({
  phase: "start",
  callId,
  name,
  argsRaw: typeof args === "string" ? args : JSON.stringify(args),
  subCalls,
})

const preparing = (callId: string, name: string): ChatToolBlock => ({
  phase: "preparing",
  callId,
  name,
  subCalls: [],
})

const settled = (
  callId: string,
  name: string,
  subCalls: readonly ChatToolBlock[] = [],
): ChatToolBlock => ({ kind: "tool-result", callId, name, subCalls })

const chat = (...roots: readonly ChatToolBlock[]): ChatSnapshotView => ({
  nodes: {
    values: () => [
      { kind: "assistant", data: { blocks: [] } },
      ...roots.map((root) => ({ kind: "tool-call", data: { root } })),
    ],
  },
})

const useChatOf =
  (snapshot: ChatSnapshotView): Select<ChatSnapshotView> =>
  (selector) =>
    selector(snapshot)

const ready = (...names: string[]): WorkspaceConnectorToolsState => ({
  status: "ready",
  tools: new Set(names),
})

const loading: WorkspaceConnectorToolsState = { status: "loading" }

const wikiEdit = { account: "ann@acme.test", page: "Home", note: "fix <b>typo</b>" }

const render = (
  snapshot: ChatSnapshotView,
  callId: string,
  tools: WorkspaceConnectorToolsState,
  dictionary: Readonly<Record<string, string>> = en,
) =>
  renderToStaticMarkup(
    createElement(ApprovalDetail, {
      callId,
      useChat: useChatOf(snapshot),
      t: translateWith(dictionary),
      tools: value(tools),
    }),
  )

describe("the call an approval card is about", () => {
  it("is found among the root calls and the calls a root call made, while it runs", () => {
    const nested = started("c2", "wiki_edit", wikiEdit)
    const snapshot = chat(
      settled("c0", "read"),
      started("c1", "run_code", { code: "" }, [nested]),
      preparing("c3", "wiki_edit"),
      settled("c4", "run_code", [started("c5", "wiki_search", { query: "a" })]),
    )
    expect(startedCallOf(snapshot, "c1")?.name).toBe("run_code")
    expect(startedCallOf(snapshot, "c2")).toBe(nested)
    expect(startedCallOf(snapshot, "c5")?.name).toBe("wiki_search")
    expect(startedCallOf(snapshot, "c0")).toBeUndefined()
    expect(startedCallOf(snapshot, "c3")).toBeUndefined()
    expect(startedCallOf(snapshot, "c9")).toBeUndefined()
  })
})

describe("the arguments of a Workspace connector call", () => {
  it("lists the account first, then the other arguments in their order, as plain text", () => {
    expect(
      approvalArgumentsOf(
        JSON.stringify({
          page: "Home",
          account: "ann@acme.test",
          size: 3,
          draft: false,
          parent: null,
          tags: ["a", "b"],
        }),
      ),
    ).toEqual([
      { key: "account", text: "ann@acme.test" },
      { key: "page", text: "Home" },
      { key: "size", text: "3" },
      { key: "draft", text: "false" },
      { key: "parent", text: "null" },
      { key: "tags", text: '[\n  "a",\n  "b"\n]' },
    ])
  })

  it("are absent when the arguments are not a JSON object", () => {
    expect(approvalArgumentsOf("{")).toBeUndefined()
    expect(approvalArgumentsOf("[1]")).toBeUndefined()
    expect(approvalArgumentsOf('"text"')).toBeUndefined()
    expect(approvalArgumentsOf("null")).toBeUndefined()
  })

  it("are shown only for a call of a tool the Host names as a Workspace connector tool", () => {
    const call = { name: "wiki_edit", argsRaw: JSON.stringify(wikiEdit) }
    expect(workspaceArgumentsOf(call, ready("wiki_edit"))?.map((row) => row.key)).toEqual([
      "account",
      "page",
      "note",
    ])
    expect(workspaceArgumentsOf(call, ready("wiki_search"))).toBeUndefined()
    expect(workspaceArgumentsOf(call, ready("wiki"))).toBeUndefined()
    expect(workspaceArgumentsOf(call, loading)).toBeUndefined()
    expect(workspaceArgumentsOf(undefined, ready("wiki_edit"))).toBeUndefined()
  })
})

describe("folding a long text", () => {
  it("keeps a short text whole and cuts a long one at its lines or characters", () => {
    expect(foldText("short", { chars: 10, lines: 2 })).toBeUndefined()
    expect(foldText("a\nb\nc", { chars: 10, lines: 2 })).toBe("a\nb")
    expect(foldText("abcdefghijkl", { chars: 10, lines: 2 })).toBe("abcdefghij")
    expect(foldText("a".repeat(ARGUMENT_FOLD.chars), ARGUMENT_FOLD)).toBeUndefined()
  })
})

describe("DSH's command in the approval card, copied", () => {
  const samples: readonly ChatSnapshotView[] = [
    chat(started("c1", "bash", { command: "ls -la" })),
    chat(started("c1", "terminal_send", { text: "make", command: "no" })),
    chat(started("c1", "bash", { command: "" })),
    chat(started("c1", "bash", "{")),
    chat(started("c1", "read", { path: "a" })),
    chat(started("c0", "run_code", { code: "" }, [started("c1", "bash", { command: "pwd" })])),
    chat(settled("c1", "bash")),
    chat(preparing("c1", "bash")),
    chat(),
  ]

  it("reads the same command as DSH's commandOf", async () => {
    const upstream = await dsh()
    const calls = [
      undefined,
      { callId: "c", name: "bash", argsRaw: '{"command":"ls"}' },
      { callId: "c", name: "terminal_send", argsRaw: '{"text":"make"}' },
      { callId: "c", name: "terminal_send", argsRaw: '{"command":"make"}' },
      { callId: "c", name: "bash", argsRaw: '{"command":3}' },
      { callId: "c", name: "bash", argsRaw: "nope" },
      { callId: "c", name: "bash", argsRaw: "null" },
    ]
    for (const call of calls) expect(commandOf(call)).toBe(upstream.commandOf(call))
  })

  it("finds the same command as DSH's ApprovalCommand", async () => {
    const upstream = await dsh()
    for (const snapshot of samples) {
      expect(approvalCommandOf(snapshot, "c1") ?? null).toBe(
        upstream.ApprovalCommand({ callId: "c1", useChat: useChatOf(snapshot) }),
      )
    }
  })

  it("is what the card shows for every call that is not a Workspace connector call", async () => {
    const upstream = await dsh()
    for (const snapshot of samples) {
      const expected = renderToStaticMarkup(
        createElement(upstream.ApprovalCommand, { callId: "c1", useChat: useChatOf(snapshot) }),
      )
      expect(render(snapshot, "c1", ready("wiki_edit"))).toBe(expected)
      expect(render(snapshot, "c1", loading)).toBe(expected)
    }
  })
})

describe("the approval card of a Workspace connector call", () => {
  it("lists each argument as its name and its value, escaped as text", () => {
    const html = render(chat(started("c1", "wiki_edit", wikiEdit)), "c1", ready("wiki_edit"))
    expect(html).toBe(
      '<dl class="dshb-approval-args" aria-label="Arguments">' +
        '<div class="dshb-approval-arg"><dt>account</dt><dd>ann@acme.test</dd></div>' +
        '<div class="dshb-approval-arg"><dt>page</dt><dd>Home</dd></div>' +
        '<div class="dshb-approval-arg"><dt>note</dt><dd>fix &lt;b&gt;typo&lt;/b&gt;</dd></div>' +
        "</dl>",
    )
  })

  it("finds the call when the model made it from inside run_code", () => {
    const snapshot = chat(
      started("c0", "run_code", { code: "" }, [started("c1", "wiki_edit", wikiEdit)]),
    )
    expect(render(snapshot, "c1", ready("wiki_edit"))).toContain("<dt>page</dt><dd>Home</dd>")
  })

  it("folds a long value behind a button that shows all of it", () => {
    const body = "x".repeat(ARGUMENT_FOLD.chars + 50)
    const snapshot = chat(started("c1", "wiki_edit", { account: "ann@acme.test", body }))
    const html = render(snapshot, "c1", ready("wiki_edit"))
    expect(html).toContain(
      `<dd><span class="dshb-approval-arg-text">${"x".repeat(ARGUMENT_FOLD.chars)}…</span>` +
        '<button type="button" class="dshb-ui-button" data-variant="row" aria-expanded="false">Show all</button></dd>',
    )
    expect(html).not.toContain(body)
    const japanese = render(snapshot, "c1", ready("wiki_edit"), ja)
    expect(japanese).toContain('aria-label="引数"')
    expect(japanese).toContain(">全文を表示</button>")
  })

  it("shows nothing when the call is not in the loaded chat or its arguments are broken", () => {
    expect(render(chat(), "c1", ready("wiki_edit"))).toBe("")
    expect(render(chat(started("c1", "wiki_edit", "{")), "c1", ready("wiki_edit"))).toBe("")
  })
})

describe("the names of the Workspace connector tools in the page", () => {
  it("follow the Host's stream", async () => {
    let disposed = 0
    const snapshots: WorkspaceConnectorToolsSnapshot[] = [{ tools: ["wiki_edit", "wiki_search"] }]
    const remote = {
      workspaceConnectors: {
        watchTools: () => ({
          dispose() {
            disposed += 1
          },
          async *[Symbol.asyncIterator]() {
            yield* snapshots
            await new Promise(() => {})
          },
        }),
      },
    } as unknown as BotCoreRemote
    const mount: Promise<RemoteMount> = Promise.resolve({ status: "mounted", remote })
    const names = watchWorkspaceConnectorTools(mount, value<object | undefined>({}))
    expect(names.getSnapshot()).toEqual({ status: "loading" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(names.getSnapshot()).toEqual(ready("wiki_edit", "wiki_search"))
    names.dispose()
    expect(disposed).toBe(1)
  })

  it("stay loading when the Remote cannot be mounted", async () => {
    const mount: Promise<RemoteMount> = Promise.resolve({ status: "failed", error: "no" })
    const names = watchWorkspaceConnectorTools(mount, value<object | undefined>({}))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(names.getSnapshot()).toEqual({ status: "loading" })
    names.dispose()
  })
})

describe("the approval detail registration", () => {
  it("shadows DSH's own detail, which Chat registers at priority 0", () => {
    const registered: { options: Record<string, unknown>; component: unknown }[] = []
    const injected: string[] = []
    const ctx = {
      effect(effect: () => (() => void) | undefined) {
        effect()
      },
      slots: {
        inject(key: string, register: () => () => void) {
          injected.push(key)
          return register()
        },
        register(options: Record<string, unknown>, component: unknown) {
          registered.push({ options, component })
          return () => {}
        },
      },
    } as unknown as ClientContext
    const tools = value<WorkspaceConnectorToolsState>(loading)
    wireApprovalDetail(ctx, tools)
    expect(APPROVAL_DETAIL_PRIORITY).toBeLessThan(0)
    expect(injected).toEqual(["conversation.approval.detail"])
    expect(registered).toHaveLength(1)
    const [entry] = registered
    if (entry === undefined) throw new Error("nothing was registered")
    expect(entry.component).toBe(ApprovalDetail)
    expect(entry.options).toMatchObject({
      name: "conversation.approval.detail",
      priority: APPROVAL_DETAIL_PRIORITY,
      locale: NAMESPACE,
    })
    expect((entry.options.inject as () => unknown)()).toEqual({ tools })
  })

  it("logs a refused registration and leaves DSH's own detail in place", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const ctx = {
      effect(effect: () => (() => void) | undefined) {
        effect()
      },
      slots: {
        inject: (_key: string, register: () => () => void) => register(),
        register() {
          throw new Error('single slot "conversation.approval.detail" already has a registration')
        },
      },
    } as unknown as ClientContext
    expect(() =>
      wireApprovalDetail(ctx, value<WorkspaceConnectorToolsState>(loading)),
    ).not.toThrow()
    expect(error).toHaveBeenCalledTimes(1)
    expect(String(error.mock.calls[0]?.[0])).toContain(`priority ${APPROVAL_DETAIL_PRIORITY}`)
    error.mockRestore()
  })
})
