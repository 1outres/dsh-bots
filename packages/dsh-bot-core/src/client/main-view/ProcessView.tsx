import type { ReactNode } from "react"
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
  return (
    <div className="dshb-mv-process" data-dshb-main-view-process={turn}>
      {entries.map((entry) => (
        <ProcessEntryView key={entry.key} t={t} entry={entry} />
      ))}
    </div>
  )
}

function ProcessEntryView({ t, entry }: { readonly t: Translate; readonly entry: ProcessEntry }) {
  switch (entry.kind) {
    case "reasoning":
      return <ReasoningRow t={t} text={entry.text} running={entry.running} />
    case "text":
      return (
        <div className="dshb-mv-markdown dshb-mv-process-text">
          <MarkdownView source={entry.text} breaks />
        </div>
      )
    case "tool":
      return <ToolCallRow t={t} call={entry.call} />
  }
}

function ReasoningRow(props: {
  readonly t: Translate
  readonly text: string
  readonly running: boolean
}) {
  const { t } = props
  return (
    <details
      className="dshb-mv-flow"
      data-variant="think"
      data-state={props.running ? "running" : "ok"}
    >
      <summary className="dshb-mv-flow-row">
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

function ToolCallRow({ t, call }: { readonly t: Translate; readonly call: ChatCall }) {
  const model = toolRowModel(call)
  const expandable = model.input !== null || model.output !== null
  const head = <ToolHead t={t} model={model} />
  return (
    <div className="dshb-mv-tool" data-variant={model.variant} data-state={model.state}>
      {expandable ? (
        <details className="dshb-mv-flow">
          <summary className="dshb-mv-flow-row">{head}</summary>
          <ToolBody t={t} model={model} />
        </details>
      ) : (
        <div className="dshb-mv-flow-row">{head}</div>
      )}
      {call.subCalls.length > 0 && (
        <div className="dshb-mv-subcalls">
          {call.subCalls.map((sub) => (
            <ToolCallRow key={sub.callId} t={t} call={sub} />
          ))}
        </div>
      )}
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
