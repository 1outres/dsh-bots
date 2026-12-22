import { type ReactNode, useEffect, useRef } from "react"
import type { ChatCall, UseTurnChat } from "../dsh/chat"
import { MarkdownView } from "../files/MarkdownView"
import { IconCode, IconModel, IconSearch, IconWrench } from "../icons"
import type { Translate } from "../types"
import { type ProcessEntry, processEntries } from "./process"
import type { DshToolVariant } from "./tool-kind"
import { type ToolRowModel, toolRowModel } from "./tool-row"
import { useTurnData } from "./use-turn-data"

export interface ProcessViewProps {
  readonly t: Translate
  readonly useChat: UseTurnChat
  readonly turn: number
}

const VARIANT_ICONS: Readonly<Record<DshToolVariant, (size: number) => ReactNode>> = {
  search: (size) => <IconSearch size={size} />,
  read: (size) => <IconSearch size={size} />,
  bash: (size) => <IconCode size={size} />,
  code: (size) => <IconCode size={size} />,
  write: (size) => <IconWrench size={size} />,
  edit: (size) => <IconWrench size={size} />,
  others: (size) => <IconWrench size={size} />,
}

const STATE_KEYS = {
  running: "mainView.process.running",
  failed: "mainView.process.failed",
  stopped: "mainView.process.stopped",
} as const

export function useProcess(useChat: UseTurnChat, turn: number): readonly ProcessEntry[] {
  const steps = useTurnData(useChat, turn, "assistant-step")
  const tools = useTurnData(useChat, turn, "tool-call")
  return processEntries(steps, tools)
}

export function ProcessView({ t, useChat, turn }: ProcessViewProps) {
  const entries = useProcess(useChat, turn)
  const container = useRef<HTMLDivElement>(null)
  const firstFocusable = entries.findIndex(
    (entry) =>
      entry.kind === "reasoning" ||
      entry.kind === "tool-failures" ||
      (entry.kind === "tool" &&
        (toolRowModel(entry.call).input !== null || toolRowModel(entry.call).output !== null)),
  )
  useEffect(() => {
    const root = container.current
    if (root === null) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("summary.dshb-mv-flow-row")
          : null
      if (target === null) return
      const rows = [...root.querySelectorAll<HTMLElement>("summary.dshb-mv-flow-row")].filter(
        (row) => row.getClientRects().length > 0,
      )
      const current = rows.indexOf(target)
      if (current === -1) return
      const next = event.key === "ArrowDown" ? current + 1 : current - 1
      const row = rows[next]
      if (row === undefined) return
      event.preventDefault()
      row.focus()
    }
    root.addEventListener("keydown", onKeyDown)
    return () => root.removeEventListener("keydown", onKeyDown)
  }, [])
  return (
    <div className="dshb-mv-process" data-dshb-main-view-process={turn} ref={container}>
      {entries.map((entry, index) => (
        <ProcessEntryView key={entry.key} t={t} entry={entry} tabStop={index === firstFocusable} />
      ))}
    </div>
  )
}

function ProcessEntryView({
  t,
  entry,
  tabStop,
}: {
  readonly t: Translate
  readonly entry: ProcessEntry
  readonly tabStop: boolean
}) {
  switch (entry.kind) {
    case "reasoning":
      return (
        <ReasoningRow t={t} text={entry.text} running={entry.running} tabIndex={tabStop ? 0 : -1} />
      )
    case "text":
      return (
        <div className="dshb-mv-markdown dshb-mv-process-text">
          <MarkdownView source={entry.text} breaks />
        </div>
      )
    case "tool":
      return <ToolCallRow t={t} call={entry.call} tabIndex={tabStop ? 0 : -1} />
    case "tool-failures":
      return (
        <ToolFailuresRow t={t} name={entry.name} calls={entry.calls} tabIndex={tabStop ? 0 : -1} />
      )
  }
}

function ReasoningRow(props: {
  readonly t: Translate
  readonly text: string
  readonly running: boolean
  readonly tabIndex: number
}) {
  const { t } = props
  return (
    <details
      className="dshb-mv-flow"
      data-variant="think"
      data-state={props.running ? "running" : "ok"}
    >
      <summary className="dshb-mv-flow-row" tabIndex={props.tabIndex}>
        <span className="dshb-mv-flow-icon">
          <IconModel size={14} />
        </span>
        <span className="dshb-mv-flow-title">
          {t(props.running ? "mainView.process.thinking" : "mainView.process.thought")}
        </span>
      </summary>
      <div className="dshb-mv-think">{props.text}</div>
    </details>
  )
}

function ToolCallRow({
  t,
  call,
  tabIndex,
}: {
  readonly t: Translate
  readonly call: ChatCall
  readonly tabIndex: number
}) {
  const model = toolRowModel(call)
  const expandable = model.input !== null || model.output !== null
  const head = <ToolHead t={t} model={model} />
  return (
    <div className="dshb-mv-tool" data-variant={model.variant} data-state={model.state}>
      {expandable ? (
        <details className="dshb-mv-flow">
          <summary className="dshb-mv-flow-row" tabIndex={tabIndex}>
            {head}
          </summary>
          <ToolBody t={t} model={model} />
        </details>
      ) : (
        <div className="dshb-mv-flow-row">{head}</div>
      )}
      {call.subCalls.length > 0 && (
        <div className="dshb-mv-subcalls">
          {call.subCalls.map((sub) => (
            <ToolCallRow key={sub.callId} t={t} call={sub} tabIndex={-1} />
          ))}
        </div>
      )}
    </div>
  )
}

function ToolFailuresRow({
  t,
  name,
  calls,
  tabIndex,
}: {
  readonly t: Translate
  readonly name: string
  readonly calls: readonly ChatCall[]
  readonly tabIndex: number
}) {
  const model = toolRowModel(calls[0] as ChatCall)
  return (
    <div className="dshb-mv-tool" data-variant={model.variant} data-state="error">
      <details className="dshb-mv-flow">
        <summary className="dshb-mv-flow-row" tabIndex={tabIndex}>
          <span className="dshb-mv-flow-icon">{VARIANT_ICONS[model.variant](14)}</span>
          <span className="dshb-mv-flow-title">{name}</span>
          <span className="dshb-mv-flow-sep" aria-hidden="true" />
          <span className="dshb-mv-flow-summary">
            {t("mainView.process.failedCount", { count: calls.length })}
          </span>
        </summary>
        <div className="dshb-mv-failure-group">
          {calls.map((call) => (
            <ToolCallRow key={call.callId} t={t} call={call} tabIndex={-1} />
          ))}
        </div>
      </details>
    </div>
  )
}

function ToolHead({ t, model }: { readonly t: Translate; readonly model: ToolRowModel }) {
  const status =
    model.state === "running" || model.state === "preparing"
      ? STATE_KEYS.running
      : model.state === "error"
        ? STATE_KEYS.failed
        : model.state === "stopped"
          ? STATE_KEYS.stopped
          : undefined
  return (
    <>
      <span className="dshb-mv-flow-icon">{VARIANT_ICONS[model.variant](14)}</span>
      <span className="dshb-mv-flow-title">{model.name}</span>
      {model.summary !== "" && (
        <>
          <span className="dshb-mv-flow-sep" aria-hidden="true" />
          <span className="dshb-mv-flow-summary">{model.summary}</span>
        </>
      )}
      {status !== undefined && <span className="dshb-mv-visually-hidden">{t(status)}</span>}
    </>
  )
}

function ToolBody({ t, model }: { readonly t: Translate; readonly model: ToolRowModel }) {
  return (
    <div className="dshb-mv-io">
      {model.input !== null && (
        <div className="dshb-mv-io-section">
          <span className="dshb-mv-io-label">{t("mainView.process.input")}</span>
          <span className="dshb-mv-io-text">{model.input}</span>
        </div>
      )}
      {model.input !== null && model.output !== null && (
        <span className="dshb-mv-io-divider" aria-hidden="true" />
      )}
      {model.output !== null && (
        <div className="dshb-mv-io-section">
          <span className="dshb-mv-io-label">{t("mainView.process.output")}</span>
          <span className="dshb-mv-io-text" data-error={model.state === "error" ? "" : undefined}>
            {model.output}
          </span>
        </div>
      )}
    </div>
  )
}
