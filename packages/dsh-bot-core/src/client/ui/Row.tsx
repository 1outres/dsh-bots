import type { ReactNode } from "react"
import { IconChevronRight, IconExternal, IconPlus } from "../icons"
import type { DataMarks } from "./marks"

export type RowTone = "danger" | "warning"

export interface RowBaseProps {
  readonly label: ReactNode
  readonly leading?: ReactNode
  readonly trailing?: ReactNode
  readonly description?: string
  readonly density?: "regular" | "compact"
  readonly marks?: DataMarks
}

export type RowMetaProps =
  | { readonly meta?: undefined; readonly metaTone?: undefined }
  | { readonly meta: ReactNode; readonly metaTone?: RowTone }

export type RowDetailProps =
  | { readonly detail?: undefined; readonly detailTone?: undefined }
  | { readonly detail: string; readonly detailTone?: RowTone }

export type RowProps = RowBaseProps & RowMetaProps & RowDetailProps

interface RowTextProps {
  readonly label: ReactNode
  readonly meta?: ReactNode
  readonly metaTone?: RowTone
  readonly detail?: string
  readonly detailTone?: RowTone
  readonly description?: string
}

function RowText(props: RowTextProps) {
  return (
    <span className="dshb-ui-row-text">
      <span className="dshb-ui-row-label">{props.label}</span>
      {props.meta !== undefined && props.meta !== null && (
        <span className="dshb-ui-row-meta" data-tone={props.metaTone}>
          {props.meta}
        </span>
      )}
      {props.detail !== undefined && (
        <span className="dshb-ui-row-detail" data-tone={props.detailTone}>
          {props.detail}
        </span>
      )}
      {props.description !== undefined && <span className="dshb-sr">{props.description}</span>}
    </span>
  )
}

function rowAttributes(props: Omit<RowBaseProps, "label">, kind: string) {
  return {
    className: "dshb-ui-row",
    "data-kind": kind,
    "data-density": props.density ?? "regular",
    title: props.description,
    ...props.marks,
  }
}

export function Row(props: RowProps) {
  return (
    <div {...rowAttributes(props, "plain")}>
      {props.leading !== undefined && <span className="dshb-ui-row-leading">{props.leading}</span>}
      <RowText {...props} />
      {props.trailing !== undefined && <div className="dshb-ui-row-trailing">{props.trailing}</div>}
    </div>
  )
}

export function BlockRow(props: RowProps & { readonly children: ReactNode }) {
  return (
    <div {...rowAttributes(props, "block")}>
      <div className="dshb-ui-row-line">
        {props.leading !== undefined && (
          <span className="dshb-ui-row-leading">{props.leading}</span>
        )}
        <RowText {...props} />
        {props.trailing !== undefined && (
          <div className="dshb-ui-row-trailing">{props.trailing}</div>
        )}
      </div>
      <div className="dshb-ui-row-block">{props.children}</div>
    </div>
  )
}

export function NavRow(props: RowProps & { onOpen(): void; readonly expanded?: boolean }) {
  return (
    <div {...rowAttributes(props, "open")} data-expanded={props.expanded === true ? "" : undefined}>
      {props.leading !== undefined && <span className="dshb-ui-row-leading">{props.leading}</span>}
      <button
        type="button"
        className="dshb-ui-row-open"
        aria-expanded={props.expanded}
        onClick={props.onOpen}
      >
        <RowText {...props} />
      </button>
      {props.trailing !== undefined && <div className="dshb-ui-row-trailing">{props.trailing}</div>}
      <span className="dshb-ui-row-chevron" aria-hidden="true">
        <IconChevronRight />
      </span>
    </div>
  )
}

export type LinkRowProps = Omit<RowBaseProps, "trailing"> &
  RowDetailProps & { readonly meta?: ReactNode; readonly href: string }

export function LinkRow(props: LinkRowProps) {
  return (
    <a
      {...rowAttributes(props, "link")}
      href={props.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {props.leading !== undefined && <span className="dshb-ui-row-leading">{props.leading}</span>}
      <RowText {...props} />
      <span className="dshb-ui-row-chevron" aria-hidden="true">
        <IconExternal />
      </span>
    </a>
  )
}

export function AddRow({
  label,
  onAdd,
  disabled,
  marks,
}: {
  readonly label: string
  onAdd(): void
  readonly disabled?: boolean
  readonly marks?: DataMarks
}) {
  return (
    <button
      type="button"
      className="dshb-ui-add-row"
      disabled={disabled}
      onClick={onAdd}
      {...marks}
    >
      <IconPlus size={14} />
      {label}
    </button>
  )
}

export function ButtonRow({
  label,
  onClick,
  tone,
  disabled,
  marks,
}: {
  readonly label: string
  onClick(): void
  readonly tone?: "danger"
  readonly disabled?: boolean
  readonly marks?: DataMarks
}) {
  return (
    <button
      type="button"
      className="dshb-ui-row dshb-ui-button-row"
      data-kind="action"
      data-density="regular"
      data-tone={tone}
      disabled={disabled}
      onClick={onClick}
      {...marks}
    >
      <span className="dshb-ui-row-label">{label}</span>
    </button>
  )
}
