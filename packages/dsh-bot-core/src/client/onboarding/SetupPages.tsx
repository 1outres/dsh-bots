import { useState } from "react"
import type { BotChannelDescriptor } from "../../shared/channels"
import type { ConnectionProviderView } from "../../shared/connections"
import { ProviderReadinessGroup } from "../accounts/ProviderReadiness"
import { sharedViewOf } from "../channels-shared/model"
import { SharedChannelGroup } from "../channels-shared/SharedChannelGroup"
import { providerReady } from "../connections-view"
import { OAuthClientGroup } from "../global-settings/ConnectionsSettings"
import { useObservable } from "../hooks"
import { IconExternal } from "../icons"
import { ChannelGroup } from "../settings/ChannelsSection"
import type { FramePage } from "../settings-frame/sections"
import { ErrorText, Group, Row } from "../ui"
import { VmHostSection } from "../vm-host/VmHostSection"
import { secretsSet } from "../web/model"
import { WebLookupSection } from "../web/WebLookupSection"
import { Actions, BackButton, Heading, SkipOrNext, type StepProps } from "./parts"

export const EXA_API_KEYS = "https://dashboard.exa.ai/api-keys"

export function WebPage(props: StepProps) {
  const { t } = props
  const state = useObservable(props.web)
  const done = state.status === "ready" && secretsSet(state.view)
  return (
    <>
      <div className="dshb-onboard-body">
        <Heading
          t={t}
          titleId={props.titleId}
          title="welcome.web.title"
          lead="welcome.web.lead"
          eyebrow="welcome.eyebrow.setup"
        />
        <WebLookupSection t={t} confirm={props.confirm} feed={props.web} text={props.text} />
        <a
          className="dshb-onboard-link"
          href={EXA_API_KEYS}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("welcome.web.getKey")}
          <IconExternal size={14} />
        </a>
      </div>
      <Actions>
        <BackButton t={t} back={props.back} />
        <SkipOrNext t={t} done={done} next={props.next} />
      </Actions>
    </>
  )
}

export function AccountsPage(props: StepProps) {
  const { t } = props
  const state = useObservable(props.connections)
  const providers = state.status === "ready" ? state.snapshot.providers : []
  const done = providers.length > 0 && providers.every(providerReady)
  return (
    <>
      <div className="dshb-onboard-body">
        <Heading
          t={t}
          titleId={props.titleId}
          title="welcome.accounts.title"
          lead="welcome.accounts.lead"
          eyebrow="welcome.eyebrow.setup"
        />
        {state.status === "loading" && (
          <Group>
            <Row label={t("connections.loading")} />
          </Group>
        )}
        {state.status === "failed" && (
          <ErrorText>{t("connections.unavailable", { message: state.failure.message })}</ErrorText>
        )}
        {providers.map((provider) => (
          <ProviderSetup
            key={provider.id}
            t={t}
            provider={provider}
            connections={props.connections}
          />
        ))}
      </div>
      <Actions>
        <BackButton t={t} back={props.back} />
        <SkipOrNext t={t} done={done} next={props.next} />
      </Actions>
    </>
  )
}

export function VmHostPage(props: StepProps) {
  const { t } = props
  const state = useObservable(props.vmHost)
  const [detail, setDetail] = useState<string | null>(null)
  const page: FramePage = {
    detail,
    open: (next) => setDetail(next),
    replace: (next) => setDetail(next),
    back: () => setDetail(null),
  }
  const done =
    state.status === "ready" &&
    state.value.status === "ready" &&
    state.value.host.placement.kind === "placed"
  return (
    <>
      <div className="dshb-onboard-body">
        <Heading
          t={t}
          titleId={props.titleId}
          title="welcome.vmHost.title"
          lead="welcome.vmHost.lead"
          eyebrow="welcome.eyebrow.setup"
        />
        <VmHostSection
          t={t}
          page={page}
          close={() => {
            void props.onboarding.finishWelcome()
          }}
          confirm={props.confirm}
          host={props.vmHost}
          openSession={props.openSession}
        />
      </div>
      <Actions>
        <BackButton t={t} back={props.back} />
        <SkipOrNext t={t} done={done} next={props.next} />
      </Actions>
    </>
  )
}

function ProviderSetup(props: {
  readonly t: StepProps["t"]
  readonly provider: ConnectionProviderView
  readonly connections: StepProps["connections"]
}) {
  const { t, provider } = props
  const { method } = provider
  switch (method.kind) {
    case "oauth":
      return (
        <OAuthClientGroup
          t={t}
          provider={provider}
          client={method.client}
          callbackPath={method.callbackPath}
          connections={props.connections}
        />
      )
    case "managed":
      return <ProviderReadinessGroup t={t} provider={provider} readiness={method.readiness} />
    case "credential":
    case "secret":
      return null
  }
}

function sharedReady(
  state: ReturnType<StepProps["sharedChannels"]["getSnapshot"]>,
  channels: readonly BotChannelDescriptor[],
): boolean {
  return channels.some(
    (channel) =>
      channel.shared === true && sharedViewOf(state, channel.id)?.status.state === "ready",
  )
}

export function ChannelsPage(props: StepProps) {
  const { t, drafts, channels } = props
  useObservable(drafts)
  const shared = useObservable(props.sharedChannels)
  return (
    <>
      <div className="dshb-onboard-body">
        <Heading
          t={t}
          titleId={props.titleId}
          title="welcome.channels.title"
          lead="welcome.channels.lead"
          eyebrow="welcome.eyebrow.setup"
        />
        {channels.map((channel) => (
          <ChannelSetup key={channel.id} {...props} channel={channel} />
        ))}
      </div>
      <Actions>
        <BackButton t={t} back={props.back} />
        <SkipOrNext
          t={t}
          done={drafts.ready(channels) || sharedReady(shared, channels)}
          next={props.next}
          skip={() => drafts.clear()}
        />
      </Actions>
    </>
  )
}

function SharedChannelSetup(props: StepProps & { readonly channel: BotChannelDescriptor }) {
  const { t, text, channel, sharedChannels } = props
  const view = sharedViewOf(useObservable(sharedChannels), channel.id)
  return (
    <section className="dshb-onboard-channel" data-dshb-welcome-channel={channel.id}>
      {view === undefined ? (
        <Group>
          <Row label={t("channels.loading")} />
        </Group>
      ) : (
        <SharedChannelGroup
          t={t}
          text={text}
          view={view}
          configure={sharedChannels.configure}
          ask={sharedChannels.ask(channel.id)}
        />
      )}
    </section>
  )
}

function ChannelSetup(props: StepProps & { readonly channel: BotChannelDescriptor }) {
  const { t, text, channel, drafts } = props
  if (channel.shared === true) return <SharedChannelSetup {...props} />
  return (
    <section className="dshb-onboard-channel" data-dshb-welcome-channel={channel.id}>
      {channel.setup !== undefined && (
        <ol className="dshb-onboard-steps">
          {channel.setup.map((step) => (
            <li key={step.en}>{text(step)}</li>
          ))}
        </ol>
      )}
      <ChannelGroup
        t={t}
        text={text}
        view={drafts.view(channel)}
        configure={(_channelId, change) => drafts.configure(channel, change)}
        ask={drafts.ask(channel)}
      />
    </section>
  )
}
