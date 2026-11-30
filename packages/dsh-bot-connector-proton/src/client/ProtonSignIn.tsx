import type { ConnectionSignInProps, ConnectionSignInUi } from "@1outres/dsh-bot-core"
import { type FormEvent, type ReactNode, useId, useMemo, useState } from "react"
import type { Translate } from "./dsh"
import { ProtonLogo } from "./logo"
import { answerOf, draftOf, type SignInView, sentDraft, signInView, textIn } from "./sign-in-model"

export interface ProtonSignInProps extends ConnectionSignInProps {
  readonly t: Translate
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const stepKeyOf = (view: SignInView) =>
  view.kind === "form" || view.kind === "verify"
    ? `${view.kind === "form" ? view.stepId : "verify"}:${JSON.stringify(view.problem ?? null)}`
    : view.kind

export function ProtonSignIn(props: ProtonSignInProps) {
  const view: SignInView = useMemo(() => signInView(props.attempt), [props.attempt])
  return <StepScreen key={stepKeyOf(view)} {...props} view={view} />
}

function Heading(props: {
  readonly ui: ConnectionSignInUi
  readonly t: Translate
  readonly title?: string
}) {
  const { Row } = props.ui
  return (
    <Row
      leading={<ProtonLogo />}
      label={props.title ?? props.t("brand.name")}
      meta={props.title === undefined ? undefined : props.t("brand.name")}
    />
  )
}

function Actions(props: {
  readonly ui: ConnectionSignInUi
  readonly problem: string | undefined
  readonly busy: string | undefined
  readonly children: ReactNode
}) {
  const { Row } = props.ui
  return (
    <Row
      label={props.problem ?? props.busy ?? ""}
      {...(props.problem === undefined ? {} : { metaTone: "danger" as const, meta: props.problem })}
      trailing={props.children}
    />
  )
}

function StepScreen(props: ProtonSignInProps & { readonly view: SignInView }) {
  const { t, view, ui } = props
  const { Row, LinkRow, Button, Input } = ui
  const formId = useId()
  const language = t("language")
  const [draft, setDraft] = useState<Record<string, string>>(() => draftOf(view))
  const [failure, setFailure] = useState<string | undefined>(undefined)

  const send = (stepId: string, values: Record<string, string>) => {
    setFailure(undefined)
    setDraft((current) => sentDraft(view, current))
    props.submit(stepId, values).catch((error: unknown) => {
      setFailure(t("submit.failed", { reason: messageOf(error) }))
    })
  }
  const cancel = (
    <Button variant="secondary" onClick={() => void props.cancel()}>
      {t("cancel")}
    </Button>
  )
  const frame = (step: string, children: ReactNode) => <div data-dshp-step={step}>{children}</div>

  switch (view.kind) {
    case "loading":
    case "ended":
      return frame(view.kind, <Heading ui={ui} t={t} title={t("loading")} />)
    case "unknown":
      return frame(
        "unknown",
        <>
          <Heading ui={ui} t={t} />
          <Actions ui={ui} problem={t("unknown", { step: view.stepId })} busy={undefined}>
            {cancel}
          </Actions>
        </>,
      )
    case "verify": {
      const problem = view.problem === undefined ? failure : textIn(language, view.problem)
      return frame(
        "verify",
        <>
          <Heading ui={ui} t={t} title={t("verify.title")} />
          <LinkRow label={t("verify.open")} meta={t("verify.lead")} href={view.url} />
          <Actions ui={ui} problem={problem} busy={view.busy ? t("working") : undefined}>
            {cancel}
            <Button variant="primary" disabled={view.busy} onClick={() => send("verify", {})}>
              {t("verify.continue")}
            </Button>
          </Actions>
        </>,
      )
    }
    case "form": {
      const submit = (event: FormEvent) => {
        event.preventDefault()
        send(view.stepId, answerOf(view, draft))
      }
      const problem = view.problem === undefined ? failure : textIn(language, view.problem)
      return frame(
        view.stepId,
        <form id={formId} aria-busy={view.busy} onSubmit={submit}>
          <Heading ui={ui} t={t} title={t(view.title)} />
          {view.fields.map((field) => (
            <Row
              key={field.key}
              label={t(field.label)}
              trailing={
                <Input
                  name={field.key}
                  label={t(field.label)}
                  type={field.input === "one-time-code" ? "text" : field.input}
                  autoComplete={field.autoComplete}
                  {...(field.input === "one-time-code" ? { inputMode: "numeric" as const } : {})}
                  disabled={view.busy}
                  value={draft[field.key] ?? ""}
                  onChange={(value) => setDraft((current) => ({ ...current, [field.key]: value }))}
                />
              }
            />
          ))}
          <Actions ui={ui} problem={problem} busy={view.busy ? t("working") : undefined}>
            {cancel}
            <Button variant="primary" type="submit" form={formId} disabled={view.busy}>
              {t(view.action)}
            </Button>
          </Actions>
        </form>,
      )
    }
  }
}
