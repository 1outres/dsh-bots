import { useState } from "react"
import {
  type BotExitsView,
  DEVICES_PER_ACCOUNT,
  type ExitStateView,
  type ExitSupport,
  type ExitView,
} from "../../shared/exits"
import type { GlobalSettingsSectionProps } from "../global-settings/sections"
import { useObservable } from "../hooks"
import type { Translate } from "../types"
import {
  BlockRow,
  Button,
  Code,
  CopyButton,
  ErrorText,
  Group,
  NoteRow,
  Row,
  StatusPill,
} from "../ui"
import type { RowTone } from "../ui/Row"
import type { ExitsClient } from "./client"
import { ExitForm } from "./ExitForm"
import { KeyRows } from "./KeyRows"
import {
  detailOf,
  devicesOf,
  EXIT_TONE,
  exitUsers,
  gatewayImageUsable,
  messageOf,
  supportText,
} from "./model"

export interface ExitsSectionProps extends GlobalSettingsSectionProps {
  readonly exits: ExitsClient
}

export function ExitsSection(props: ExitsSectionProps) {
  const { t, exits } = props
  const state = useObservable(exits)
  if (state.status === "loading") {
    return (
      <Group>
        <Row label={t("exits.loading")} />
      </Group>
    )
  }
  if (state.status === "failed") {
    return <ErrorText>{t("exits.unavailable", { message: state.message })}</ErrorText>
  }
  return <ExitsBody {...props} view={state.value} />
}

function ExitsBody(props: ExitsSectionProps & { readonly view: BotExitsView }) {
  const { t, exits, view } = props
  const [failure, setFailure] = useState<string | null>(null)
  const run = async (work: () => Promise<unknown>) => {
    setFailure(null)
    try {
      await work()
    } catch (cause) {
      setFailure(messageOf(cause))
    }
  }
  return (
    <div className="dshb-settings-groups" data-dshb-exits="">
      <SupportGroup
        t={t}
        support={view.support}
        devices={devicesOf(view)}
        onCheck={() => void run(() => exits.checkExits())}
      />
      {view.exits.map((exit) => (
        <ExitGroup key={exit.id} {...props} exit={exit} run={run} />
      ))}
      {failure !== null && <ErrorText>{failure}</ErrorText>}
      {view.support.kind === "ready" && (
        <ExitForm
          t={t}
          title={t("exits.add.title")}
          action={t("exits.add.action")}
          named
          submit={(input) => exits.addExit(input)}
        />
      )}
    </div>
  )
}

function SupportGroup({
  t,
  support,
  devices,
  onCheck,
}: {
  readonly t: Translate
  readonly support: ExitSupport
  readonly devices: number
  onCheck(): void
}) {
  const check = (
    <Button variant="secondary" onClick={onCheck} marks={{ "data-dshb-exits-check": "" }}>
      {t("exits.check")}
    </Button>
  )
  if (support.kind !== "ready") {
    return (
      <Group>
        <Row
          label={t("exits.support")}
          {...detailOf(supportText(t, support), "warning")}
          marks={{ "data-dshb-exits-support": support.kind }}
          trailing={support.kind === "unavailable" ? check : undefined}
        />
      </Group>
    )
  }
  const { total, free } = support.networks
  return (
    <Group>
      <Row
        label={t("exits.networks")}
        detail={t("exits.networks.detail", { free, total })}
        {...(free === 0 ? { detailTone: "warning" as const } : {})}
        marks={{ "data-dshb-exits-support": support.kind }}
        trailing={check}
      />
      {support.unconfirmed.length > 0 && (
        <NoteRow
          tone="warning"
          text={t("exits.networks.unconfirmed", { networks: support.unconfirmed.join(", ") })}
        />
      )}
      {support.image !== "ready" && (
        <NoteRow
          tone={support.image === "downloadable" ? undefined : "warning"}
          text={t(`exits.image.${support.image}`)}
        />
      )}
      <Row
        label={t("exits.devices")}
        {...detailOf(
          t("exits.devices.detail", { count: devices, limit: DEVICES_PER_ACCOUNT }),
          devices > DEVICES_PER_ACCOUNT ? "warning" : undefined,
        )}
        marks={devices > DEVICES_PER_ACCOUNT ? { "data-dshb-exits-devices-over": "" } : undefined}
      />
      <NoteRow text={t("exits.limits")} />
    </Group>
  )
}

const STATE_TONE: Readonly<Record<ExitStateView["kind"], RowTone | undefined>> = {
  absent: undefined,
  checking: undefined,
  up: undefined,
  down: "warning",
  quarantined: "danger",
}

function stateText(t: Translate, { state }: ExitView): string | undefined {
  switch (state.kind) {
    case "absent":
      return t("exits.state.absent.detail")
    case "checking":
    case "up":
      return undefined
    case "down":
    case "quarantined":
      return state.reason
  }
}

function ExitGroup({
  t,
  exits,
  view,
  exit,
  confirm,
  run,
}: ExitsSectionProps & {
  readonly view: BotExitsView
  readonly exit: ExitView
  run(work: () => Promise<unknown>): Promise<void>
}) {
  const [replacing, setReplacing] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const users = exitUsers(view, exit.id)
  const detail = stateText(t, exit)
  const clear = async () => {
    const confirmed = await confirm({
      title: t("exits.clear.title", { exit: exit.label }),
      description: t("exits.clear.description"),
      confirm: t("exits.clear.accept"),
      tone: "danger",
    })
    if (confirmed) await run(() => exits.clearExit(exit.id))
  }
  const stopped = async () => {
    const confirmed = await confirm({
      title: t("exits.abandoned.title"),
      description: t("exits.abandoned.description", { vm: `dsh-exit-${exit.id}` }),
      confirm: t("exits.abandoned.accept"),
      tone: "danger",
    })
    if (confirmed) await run(() => exits.forgetAbandonedGateways(exit.id))
  }
  const rebuild = async () => {
    const confirmed = await confirm({
      title: t("exits.rebuild.title", { exit: exit.label }),
      description: t("exits.rebuild.description"),
      confirm: t("exits.rebuild"),
      tone: "danger",
    })
    if (!confirmed) return
    setRebuilding(true)
    await run(() => exits.rebuildExitGateway(exit.id))
    setRebuilding(false)
  }
  const remove = async () => {
    const confirmed = await confirm({
      title: t("exits.remove.title", { exit: exit.label }),
      description: t("exits.remove.description"),
      confirm: t("exits.remove.accept"),
      tone: "danger",
    })
    if (confirmed) await run(() => exits.removeExit(exit.id))
  }
  return (
    <>
      <Group title={exit.label} marks={{ "data-dshb-exit": exit.id }}>
        <Row
          label={t("exits.state")}
          {...detailOf(detail, STATE_TONE[exit.state.kind])}
          trailing={
            <>
              <StatusPill
                tone={EXIT_TONE[exit.state.kind]}
                label={t(`exits.state.${exit.state.kind}`)}
                marks={{ "data-dshb-exit-state": exit.state.kind }}
              />
              {exit.state.kind === "quarantined" && (
                <Button variant="secondary" onClick={() => void clear()}>
                  {t("exits.clear")}
                </Button>
              )}
            </>
          }
        />
        {exit.abandoned.length > 0 && (
          <NoteRow
            tone="danger"
            text={t("exits.abandoned", {
              hosts: exit.abandoned.join(", "),
              vm: `dsh-exit-${exit.id}`,
            })}
            trailing={
              <Button variant="secondary" onClick={() => void stopped()}>
                {t("exits.abandoned.accept")}
              </Button>
            }
            marks={{ "data-dshb-exit-abandoned": "" }}
          />
        )}
        {exit.state.kind === "up" && (
          <Row label={t("exits.address")} trailing={<Code>{exit.state.address}</Code>} />
        )}
        <Row label={t("exits.relay")} trailing={<Code>{exit.relay}</Code>} />
        <Row
          label={t("exits.users")}
          meta={users.length === 0 ? t("exits.users.none") : users.join(", ")}
          trailing={
            view.support.kind === "ready"
              ? t("exits.users.count", {
                  count: users.length + exit.phones.length,
                  limit: view.support.botsPerExit,
                })
              : undefined
          }
        />
        {exit.phones.length > 0 && (
          <Row
            label={t("exits.phones")}
            meta={exit.phones.join(", ")}
            marks={{ "data-dshb-exit-phones": "" }}
          />
        )}
        <KeyRows t={t} exit={exit} exits={exits} confirm={confirm} run={run} />
        {exit.setupCommand !== null && (
          <BlockRow
            label={t("exits.acl")}
            detail={t("exits.acl.detail")}
            trailing={
              <CopyButton
                text={exit.setupCommand}
                label={t("exits.copy")}
                copiedLabel={t("exits.copied")}
              />
            }
          >
            <Code>{exit.setupCommand}</Code>
          </BlockRow>
        )}
        <Row
          label={t("exits.gateway")}
          detail={t("exits.gateway.detail", { vm: `dsh-exit-${exit.id}` })}
          trailing={
            <Button
              variant="secondary"
              disabled={rebuilding || !gatewayImageUsable(view.support)}
              onClick={() => void rebuild()}
              marks={{ "data-dshb-exit-rebuild": "" }}
            >
              {t("exits.rebuild")}
            </Button>
          }
        />
        <Row
          label={t("exits.key")}
          trailing={
            <>
              <Button
                variant="secondary"
                disabled={
                  replacing || view.support.kind !== "ready" || exit.keyChange?.state === "checking"
                }
                onClick={() => setReplacing(true)}
                marks={{ "data-dshb-exit-replace": "" }}
              >
                {t("exits.replace")}
              </Button>
              <Button
                variant="secondary"
                tone="danger"
                disabled={users.length > 0}
                onClick={() => void remove()}
                marks={{ "data-dshb-exit-remove": "" }}
              >
                {t("exits.remove")}
              </Button>
            </>
          }
        />
      </Group>
      {replacing && (
        <ExitForm
          t={t}
          title={t("exits.replace.title", { exit: exit.label })}
          action={t("exits.replace")}
          named={false}
          submit={({ config }) => exits.replaceExitKey(exit.id, config)}
          cancel={() => setReplacing(false)}
        />
      )}
    </>
  )
}
