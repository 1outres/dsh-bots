import { useState } from "react"
import type { BotExitsView } from "../../shared/exits"
import { useObservable } from "../hooks"
import type { FrameConfirmation } from "../settings-frame/flow"
import type { Translate } from "../types"
import { Button, Code, ErrorText, Group, NoteRow, Row, Select } from "../ui"
import { changeRoute, recheckRoute } from "./actions"
import type { ExitsClient } from "./client"
import {
  choiceOf,
  detailOf,
  exitOf,
  messageOf,
  routeChoices,
  routeOf,
  sharersOf,
  supportText,
} from "./model"

export interface RouteGroupProps {
  readonly t: Translate
  readonly bot: { readonly id: string; readonly name: string }
  readonly exits: ExitsClient
  confirm(request: FrameConfirmation): Promise<boolean>
}

export function RouteGroup(props: RouteGroupProps) {
  const { t, exits } = props
  const state = useObservable(exits)
  if (state.status === "loading") return null
  if (state.status === "failed") {
    return <ErrorText>{t("exits.unavailable", { message: state.message })}</ErrorText>
  }
  return <RouteBody {...props} view={state.value} />
}

export function RecheckRow({
  t,
  disabled,
  onRecheck,
}: {
  readonly t: Translate
  readonly disabled: boolean
  onRecheck(): void
}) {
  return (
    <Row
      label={t("exits.recheck.label")}
      trailing={
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={onRecheck}
          marks={{ "data-dshb-route-recheck": "" }}
        >
          {t("exits.recheck")}
        </Button>
      }
    />
  )
}

function RouteBody({
  t,
  bot,
  exits,
  confirm,
  view,
}: RouteGroupProps & { readonly view: BotExitsView }) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const stored = routeOf(view, bot.id)
  const route = stored?.route ?? null
  const exit = route?.kind === "exit" ? exitOf(view, route.exitId) : undefined
  const sharers = route?.kind === "exit" ? sharersOf(view, route.exitId, bot.id) : []
  const unsupported = supportText(t, view.support)
  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setFailure(null)
    try {
      await work()
    } catch (cause) {
      setFailure(messageOf(cause))
    } finally {
      setBusy(false)
    }
  }
  const action = { t, view, bot, exits, confirm }
  return (
    <>
      <Group title={t("exits.route")} marks={{ "data-dshb-route": "" }}>
        <Row
          label={t("exits.route.label")}
          {...detailOf(
            sharers.length === 0 ? undefined : t("exits.shared", { bots: sharers.join(", ") }),
          )}
          trailing={
            <Select
              value={choiceOf(route)}
              choices={routeChoices(t, view, bot.id)}
              label={t("exits.route.label")}
              disabled={busy}
              onChange={(choice) => void act(() => changeRoute(action, choice))}
              marks={{ "data-dshb-route-select": "" }}
            />
          }
        />
        {exit?.state.kind === "up" && (
          <Row label={t("exits.address")} trailing={<Code>{exit.state.address}</Code>} />
        )}
        {(exit?.state.kind === "down" || exit?.state.kind === "quarantined") && (
          <NoteRow
            tone="danger"
            text={t(`exits.route.${exit.state.kind}`, { reason: exit.state.reason })}
          />
        )}
        {route === null && (
          <NoteRow
            tone="danger"
            text={t("exits.route.missing")}
            marks={{ "data-dshb-route-missing": "" }}
          />
        )}
        {stored !== undefined && stored.hold !== null && (
          <NoteRow
            tone="danger"
            text={t("exits.route.held", { reason: stored.hold.reason })}
            marks={{ "data-dshb-route-held": "" }}
          />
        )}
        {view.support.kind === "ready" &&
          view.support.networks.free === 0 &&
          route?.kind !== "exit" && (
            <NoteRow
              tone="warning"
              text={t("exits.route.noNetwork")}
              marks={{ "data-dshb-route-no-network": "" }}
            />
          )}
        {route !== null && (
          <RecheckRow
            t={t}
            disabled={busy || exit?.state.kind === "quarantined"}
            onRecheck={() => void act(() => recheckRoute(action))}
          />
        )}
        {unsupported !== undefined && <NoteRow text={unsupported} />}
        {route?.kind === "exit" && (
          <NoteRow text={t("exits.limits")} marks={{ "data-dshb-route-limits": "" }} />
        )}
      </Group>
      {failure !== null && <ErrorText>{failure}</ErrorText>}
    </>
  )
}
