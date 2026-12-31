import type { Context } from "@deepseek-ai/cordis"
import { Remote, type RemoteStream, TypertRemoteService } from "@deepseek-ai/dsh-typert-protocol"
import type { ConnectorJson } from "@loutres/dsh-connectors/contract"
import type {
  BotConnectorActionsApi,
  BotConnectorActionsSnapshot,
  ConnectorDecision,
  ConnectorDecisionResult,
  ConnectorWaitingSnapshot,
} from "../shared/approvals"
import type {
  BotAccepted,
  BotCreateInput,
  BotCreationOffer,
  BotsApi,
  BotsSnapshot,
  BotUpdateInput,
  BotView,
} from "../shared/bots"
import type {
  BotChannelChange,
  BotChannelCheck,
  BotChannelConfigureResult,
  BotChannelDefault,
  BotChannelInspection,
  BotChannelOptions,
  BotChannelSettingsRef,
  BotChannelSharedChange,
  BotChannelSharedConfigureResult,
  BotChannelSharedSnapshot,
  BotChannelsApi,
  BotChannelsSnapshot,
} from "../shared/channels"
import type {
  BotEnvironmentApi,
  BotEnvironmentSpec,
  BotEnvironmentView,
} from "../shared/environment"
import type {
  BotEnvironmentHostApi,
  BotEnvironmentHostState,
  CustomConnectRequest,
  CustomCredential,
  CustomPreview,
  IdentityRemoval,
} from "../shared/environment-host"
import type { BotExitsApi, BotExitsView, BotRoute, ExitAddRequest } from "../shared/exits"
import type {
  BotFeedbackApi,
  BotFeedbackView,
  FeedbackReportView,
  FeedbackStatus,
} from "../shared/feedback"
import type {
  BotByteReadOptions,
  BotDirectoryListing,
  BotFileBytes,
  BotFileRange,
  BotFileSearchRequest,
  BotFileSearchResult,
  BotFileStat,
  BotFileText,
} from "../shared/files"
import type { BotFilesApi } from "../shared/files-api"
import type { BotHeartbeatApi, BotHeartbeatView, HeartbeatSettings } from "../shared/heartbeat"
import type { BotInboxApi, ConnectorEventDelivery } from "../shared/inbox"
import type {
  BotInquiriesApi,
  BotInquiriesSnapshot,
  InquiryAnswerResult,
  InquiryWaitingSnapshot,
} from "../shared/inquiries"
import type {
  BotAnswerResult,
  BotInteractionAnswer,
  BotInteractionsApi,
  BotInteractionsSnapshot,
} from "../shared/interactions"
import type {
  BotMainInputApi,
  MainAppendResult,
  MainInputState,
  MainInputSubmission,
  MainPendingResult,
  MainSendResult,
  MainStageRequest,
  MainStageResult,
  MainStopResult,
} from "../shared/main-input"
import type {
  BotMainViewApi,
  MainTimelineCursor,
  MainTimelineFrame,
  MainTimelineImageData,
  MainTimelinePage,
  MainTimelinePosition,
} from "../shared/main-view"
import type {
  BotMainsApi,
  BotMainsView,
  MainRotationOutcome,
  MainRotationOverride,
  MainRotationSettings,
} from "../shared/mains"
import type {
  BotManagedAnswerer,
  BotManagedSession,
  BotManagedSessionsApi,
  BotManagedSessionsSnapshot,
} from "../shared/managed-sessions"
import type { BotMigrationApi, BotMigrationView } from "../shared/migration"
import type { BotModelCatalog, BotModelsChange, BotModelsView } from "../shared/models"
import type {
  BotNotesApi,
  BotNotesStatus,
  NoteDocument,
  NoteFilter,
  NoteListing,
  NoteMonth,
  NoteSearch,
} from "../shared/notes"
import type {
  BotOnboardingApi,
  BotOnboardingView,
  BotWelcomeChannelSetup,
} from "../shared/onboarding"
import type { BotConnectorPanelsSnapshot, BotConnectorStreamsApi } from "../shared/panels"
import type {
  BotGroupChange,
  BotGroupInput,
  BotGroupJoin,
  BotGroupsApi,
  BotGroupsSnapshot,
  BotGroupView,
  BotPeerMessagePage,
} from "../shared/peers"
import type { BotReadingApi, BotReadingSnapshot } from "../shared/reading"
import type { RemoteNamespace } from "../shared/remote-contract"
import type {
  BotSettingRevertResult,
  BotSettingsApi,
  BotSettingsHistoryView,
} from "../shared/settings"
import type { BotSkillHistory, BotSkillsApi, BotSkillsView, SkillVersion } from "../shared/skills"
import type {
  BotSpaceDiscarded,
  BotSpaceFrame,
  BotSpaceLinkCreated,
  BotSpaceLinkRequest,
  BotSpaceSourceRequest,
  BotSpacesApi,
  BotSpacesSettings,
  BotSpacesView,
  BotSpaceView,
  SpaceVisibility,
} from "../shared/spaces"
import type { BotToolExecution } from "../shared/tool-execution"
import type {
  BotVaultsApi,
  BotVaultsSnapshot,
  BotVaultView,
  VaultAccountRequest,
  VaultAccountView,
  VaultGrantChange,
  VaultGrantRequest,
  VaultGrantView,
  VaultIncidentView,
  VaultItemView,
} from "../shared/vaults"
import type {
  HostKeyScan,
  SetupInspection,
  SetupInspectRequest,
  SetupInvestigation,
  SetupStartRequest,
  SshIdentityView,
  SshTarget,
} from "../shared/vm-host-setup"
import type {
  BotWebApi,
  BotWebCapability,
  BotWebSecretChange,
  BotWebTestResult,
  BotWebView,
} from "../shared/web"
import type {
  BotWorkspaceGrant,
  BotWorkspaceOptions,
  BotWorkspaceSettings,
  BotWorkspaceSettingsChange,
  BotWorkspacesApi,
  BotWorkspacesSnapshot,
} from "../shared/workspaces"
import type { ConnectorApprovals } from "./approvals/approvals"
import type { ChannelPanel } from "./channels/panel"
import type { SharedChannelPanel } from "./channels/shared-panel"
import type { EnvironmentHostPanel } from "./environment-host/panel"
import type { EnvironmentPanel } from "./environment-spec/panel"
import type { ExitsPanel } from "./exits/panel"
import type { FeedbackPanel } from "./feedback/panel"
import type { BotFiles } from "./files"
import type { HeartbeatPanel } from "./heartbeat/panel"
import type { InboxDeliveries } from "./inbox/deliveries"
import type { InquiryAnswers } from "./inquiries/answers"
import type { InteractionPanel } from "./interactions/panel"
import type { BotLifecycle } from "./lifecycle"
import type { MainInputPanel } from "./main-input/panel"
import type { MainView } from "./main-view/panel"
import type { MainPanel } from "./mains/panel"
import type { ManagedPanel } from "./managed/panel"
import type { WorkspacesPanel } from "./managed/workspaces-panel"
import type { MigrationService } from "./migration/service"
import { type ModelPanel, remoteModelsError } from "./models/panel"
import type { NotesPanel } from "./notes/panel"
import type { OnboardingPanel } from "./onboarding/panel"
import type { PeerPanel } from "./peers/panel"
import { remoteToolExecutionError } from "./preset/panel"
import type { ReadingTracker } from "./reading/tracker"
import type { BotRegistry } from "./registry"
import type { SettingsPanel } from "./settings/panel"
import type { SkillPanel } from "./skills/panel"
import type { SpacesPanel } from "./spaces/panel"
import { watchStream } from "./stream"
import type { BotConnectorPanels } from "./target/panels"
import type { VaultPanel } from "./vaults/panel"
import type { WebPanel } from "./web/panel"

export const BOTS_REMOTE = "bots" satisfies RemoteNamespace

export interface BotsBackend {
  readonly lifecycle: BotLifecycle
  readonly update: BotRegistry["update"]
  readonly creationOptions: () => Promise<BotCreationOffer>
  readonly createSession: (botId: string) => Promise<{ sessionId: string }>
  readonly models: ModelPanel
  readonly setToolExecution: (id: unknown, toolExecution: unknown) => Promise<BotView>
}

const BACKEND = Symbol("botsBackend")

const ACCEPTED: BotAccepted = { accepted: true }

export class BotsRemoteService extends TypertRemoteService implements BotsApi {
  [BACKEND]: BotsBackend

  constructor(ctx: Context, backend: BotsBackend) {
    super(ctx, BOTS_REMOTE)
    this[BACKEND] = backend
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotsSnapshot> {
    const { lifecycle } = this[BACKEND]
    yield* watchStream(
      () => lifecycle.snapshot(),
      (listener) => lifecycle.subscribe(listener),
      signal,
    )
  }

  @Remote
  async create(input: BotCreateInput): Promise<{ id: string }> {
    try {
      return { id: await this[BACKEND].lifecycle.create(input) }
    } catch (error) {
      throw remoteModelsError(error)
    }
  }

  @Remote
  async creationOptions(): Promise<BotCreationOffer> {
    return this[BACKEND].creationOptions()
  }

  @Remote
  async retryCreate(id: string): Promise<BotAccepted> {
    await this[BACKEND].lifecycle.retryCreate(id)
    return ACCEPTED
  }

  @Remote
  async discardCreate(id: string): Promise<BotAccepted> {
    await this[BACKEND].lifecycle.discardCreate(id)
    return ACCEPTED
  }

  @Remote
  update(id: string, input: BotUpdateInput): Promise<BotView> {
    return this[BACKEND].update(id, input)
  }

  @Remote
  createSession(botId: string): Promise<{ sessionId: string }> {
    return this[BACKEND].createSession(botId)
  }

  @Remote
  async models(id: string): Promise<BotModelsView> {
    return this[BACKEND].models.view(id)
  }

  @Remote({ mode: "stream" })
  async *watchModels(id: string, signal?: AbortSignal): AsyncIterable<BotModelsView> {
    const { models } = this[BACKEND]
    models.view(id)
    yield* watchStream(
      () => models.view(id),
      (listener) => models.subscribe((botId) => botId === id && listener()),
      signal,
    )
  }

  @Remote
  configureModels(id: string, change: BotModelsChange): Promise<BotModelsView> {
    return this[BACKEND].models.configure(id, change)
  }

  @Remote
  setFastModeAllowed(id: string, allowed: boolean): Promise<BotModelsView> {
    return this[BACKEND].models.setFastModeAllowed(id, allowed)
  }

  @Remote
  modelCatalog(): Promise<BotModelCatalog> {
    return this[BACKEND].models.catalog()
  }

  @Remote
  async setToolExecution(id: string, toolExecution: BotToolExecution): Promise<BotView> {
    try {
      return await this[BACKEND].setToolExecution(id, toolExecution)
    } catch (error) {
      throw remoteToolExecutionError(error)
    }
  }

  @Remote
  async removeBot(id: string): Promise<BotAccepted> {
    await this[BACKEND].lifecycle.remove(id)
    return ACCEPTED
  }

  @Remote
  async retryRemove(id: string): Promise<BotAccepted> {
    await this[BACKEND].lifecycle.retryRemove(id)
    return ACCEPTED
  }

  @Remote
  async dismissRemove(id: string): Promise<BotAccepted> {
    await this[BACKEND].lifecycle.dismissRemove(id)
    return ACCEPTED
  }
}

export const BOT_FILES_REMOTE = "botFiles" satisfies RemoteNamespace

const FILES = Symbol("botFiles")

export class BotFilesRemoteService extends TypertRemoteService implements BotFilesApi {
  [FILES]: BotFiles

  constructor(ctx: Context, files: BotFiles) {
    super(ctx, BOT_FILES_REMOTE)
    this[FILES] = files
  }

  @Remote
  stat(sessionId: string, path: string, signal?: AbortSignal): Promise<BotFileStat> {
    return this[FILES].stat(sessionId, path, signal)
  }

  @Remote
  read(
    sessionId: string,
    path: string,
    range?: BotFileRange,
    signal?: AbortSignal,
  ): Promise<BotFileText> {
    return this[FILES].read(sessionId, path, range, signal)
  }

  @Remote
  readBytes(
    sessionId: string,
    path: string,
    options?: BotByteReadOptions,
    signal?: AbortSignal,
  ): Promise<BotFileBytes> {
    return this[FILES].readBytes(sessionId, path, options, signal)
  }

  @Remote
  list(sessionId: string, path: string, signal?: AbortSignal): Promise<BotDirectoryListing> {
    return this[FILES].list(sessionId, path, signal)
  }

  @Remote
  search(
    sessionId: string,
    request: BotFileSearchRequest,
    signal?: AbortSignal,
  ): Promise<BotFileSearchResult> {
    return this[FILES].search(sessionId, request, signal)
  }
}

export const BOT_CHANNELS_REMOTE = "botChannels" satisfies RemoteNamespace

const PANEL = Symbol("botChannelPanel")
const SHARED_PANEL = Symbol("botSharedChannelPanel")
const WATCHED = Symbol("botChannelChanges")

export class BotChannelsRemoteService extends TypertRemoteService implements BotChannelsApi {
  [PANEL]: ChannelPanel;
  [SHARED_PANEL]: SharedChannelPanel;
  [WATCHED]: (listener: () => void) => () => void

  constructor(
    ctx: Context,
    panels: { readonly bots: ChannelPanel; readonly shared: SharedChannelPanel },
    subscribe: (listener: () => void) => () => void,
  ) {
    super(ctx, BOT_CHANNELS_REMOTE)
    this[PANEL] = panels.bots
    this[SHARED_PANEL] = panels.shared
    this[WATCHED] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watchShared(signal?: AbortSignal): AsyncIterable<BotChannelSharedSnapshot> {
    const panel = this[SHARED_PANEL]
    yield* watchStream(() => panel.snapshot(), this[WATCHED], signal)
  }

  @Remote
  configureShared(
    channelId: string,
    change: BotChannelSharedChange,
  ): Promise<BotChannelSharedConfigureResult> {
    return this[SHARED_PANEL].configure(channelId, change)
  }

  @Remote
  async defaults(): Promise<readonly BotChannelDefault[]> {
    return this[SHARED_PANEL].defaults()
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotChannelsSnapshot> {
    const panel = this[PANEL]
    panel.snapshot(botId)
    yield* watchStream(() => panel.snapshot(botId), this[WATCHED], signal)
  }

  @Remote
  configure(
    botId: string,
    channelId: string,
    change: BotChannelChange,
  ): Promise<BotChannelConfigureResult> {
    return this[PANEL].configure(botId, channelId, change)
  }

  @Remote
  options(
    channelId: string,
    settings: BotChannelSettingsRef,
    source: string,
    signal?: AbortSignal,
  ): Promise<BotChannelOptions> {
    return this[PANEL].options(channelId, settings, source, signal)
  }

  @Remote
  inspect(
    channelId: string,
    settings: BotChannelSettingsRef,
    signal?: AbortSignal,
  ): Promise<BotChannelInspection> {
    return this[PANEL].inspect(channelId, settings, signal)
  }

  @Remote
  check(
    channelId: string,
    settings: BotChannelSettingsRef,
    signal?: AbortSignal,
  ): Promise<BotChannelCheck> {
    return this[PANEL].check(channelId, settings, signal)
  }
}

export const BOT_INTERACTIONS_REMOTE = "botInteractions" satisfies RemoteNamespace

const INTERACTIONS = Symbol("botInteractionPanel")
const INTERACTION_CHANGES = Symbol("botInteractionChanges")

export class BotInteractionsRemoteService
  extends TypertRemoteService
  implements BotInteractionsApi
{
  [INTERACTIONS]: InteractionPanel;
  [INTERACTION_CHANGES]: (listener: () => void) => () => void

  constructor(
    ctx: Context,
    panel: InteractionPanel,
    subscribe: (listener: () => void) => () => void,
  ) {
    super(ctx, BOT_INTERACTIONS_REMOTE)
    this[INTERACTIONS] = panel
    this[INTERACTION_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watch(sessionId: string, signal?: AbortSignal): AsyncIterable<BotInteractionsSnapshot> {
    const panel = this[INTERACTIONS]
    panel.snapshot(sessionId)
    yield* watchStream(() => panel.snapshot(sessionId), this[INTERACTION_CHANGES], signal)
  }

  @Remote
  answer(
    sessionId: string,
    interactionId: string,
    answer: BotInteractionAnswer,
    requestId: string,
  ): Promise<BotAnswerResult> {
    return this[INTERACTIONS].answer(sessionId, interactionId, answer, requestId)
  }

  @Remote
  hold(sessionId: string, interactionId: string): Promise<BotAnswerResult> {
    return this[INTERACTIONS].hold(sessionId, interactionId)
  }
}

export const BOT_CONNECTOR_ACTIONS_REMOTE = "botConnectorActions" satisfies RemoteNamespace

const APPROVALS = Symbol("botConnectorApprovals")

export class BotConnectorActionsRemoteService
  extends TypertRemoteService
  implements BotConnectorActionsApi
{
  [APPROVALS]: ConnectorApprovals

  constructor(ctx: Context, approvals: ConnectorApprovals) {
    super(ctx, BOT_CONNECTOR_ACTIONS_REMOTE)
    this[APPROVALS] = approvals
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotConnectorActionsSnapshot> {
    const approvals = this[APPROVALS]
    approvals.views(botId)
    yield* watchStream(
      () => ({ botId, actions: approvals.views(botId) }),
      (listener) => approvals.subscribe((action) => action.botId === botId && listener()),
      signal,
    )
  }

  @Remote({ mode: "stream" })
  async *watchWaiting(signal?: AbortSignal): AsyncIterable<ConnectorWaitingSnapshot> {
    const approvals = this[APPROVALS]
    yield* watchStream(
      () => ({ waiting: approvals.waiting() }),
      (listener) => approvals.subscribe(() => listener()),
      signal,
    )
  }

  @Remote
  decide(
    botId: string,
    actionId: string,
    decision: ConnectorDecision,
    requestId: string,
  ): Promise<ConnectorDecisionResult> {
    return this[APPROVALS].fromWeb(
      this.ctx.invocation?.peer.principal,
      botId,
      actionId,
      decision,
      requestId,
    )
  }
}

export const BOT_CONNECTOR_STREAMS_REMOTE = "botConnectorStreams" satisfies RemoteNamespace

const STREAMS = Symbol("botConnectorStreams")

export class BotConnectorStreamsRemoteService
  extends TypertRemoteService
  implements BotConnectorStreamsApi
{
  [STREAMS]: BotConnectorPanels

  constructor(ctx: Context, panels: BotConnectorPanels) {
    super(ctx, BOT_CONNECTOR_STREAMS_REMOTE)
    this[STREAMS] = panels
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotConnectorPanelsSnapshot> {
    const panels = this[STREAMS]
    panels.snapshot(botId)
    yield* watchStream(
      () => panels.snapshot(botId),
      (listener) => panels.subscribe(botId, listener),
      signal,
    )
  }

  @Remote({ mode: "stream" })
  async *open(
    botId: string,
    entryId: string,
    stream: string,
    signal?: AbortSignal,
  ): RemoteStream<ConnectorJson, ConnectorJson> {
    const invocation = this.ctx.invocation
    if (invocation === undefined)
      throw new Error("a connector's stream opens only from a Remote call")
    yield* this[STREAMS].open({
      caller: invocation.peer.principal,
      botId,
      entryId,
      stream,
      uplink: invocation.uplink(),
      signal: signal ?? invocation.signal,
    })
  }
}

export const BOT_WEB_REMOTE = "botWeb" satisfies RemoteNamespace

const WEB = Symbol("botWebPanel")
const WEB_CHANGES = Symbol("botWebChanges")

export class BotWebRemoteService extends TypertRemoteService implements BotWebApi {
  [WEB]: WebPanel;
  [WEB_CHANGES]: (listener: () => void) => () => void

  constructor(ctx: Context, panel: WebPanel, subscribe: (listener: () => void) => () => void) {
    super(ctx, BOT_WEB_REMOTE)
    this[WEB] = panel
    this[WEB_CHANGES] = subscribe
  }

  @Remote
  async view(): Promise<BotWebView> {
    return this[WEB].view()
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotWebView> {
    const panel = this[WEB]
    yield* watchStream(() => panel.view(), this[WEB_CHANGES], signal)
  }

  @Remote
  setEnabled(capability: BotWebCapability, enabled: boolean): Promise<BotWebView> {
    return this[WEB].setEnabled(capability, enabled)
  }

  @Remote
  setSecret(key: string, change: BotWebSecretChange): Promise<BotWebView> {
    return this[WEB].setSecret(key, change)
  }

  @Remote
  test(): Promise<BotWebTestResult> {
    return this[WEB].test()
  }
}

export const BOT_MANAGED_SESSIONS_REMOTE = "botManagedSessions" satisfies RemoteNamespace

const MANAGED = Symbol("botManagedSessionsPanel")
const MANAGED_CHANGES = Symbol("botManagedSessionsChanges")

export class BotManagedSessionsRemoteService
  extends TypertRemoteService
  implements BotManagedSessionsApi
{
  [MANAGED]: ManagedPanel;
  [MANAGED_CHANGES]: (listener: () => void) => () => void

  constructor(ctx: Context, panel: ManagedPanel, subscribe: (listener: () => void) => () => void) {
    super(ctx, BOT_MANAGED_SESSIONS_REMOTE)
    this[MANAGED] = panel
    this[MANAGED_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotManagedSessionsSnapshot> {
    const panel = this[MANAGED]
    yield* watchStream(() => panel.snapshot(), this[MANAGED_CHANGES], signal)
  }

  @Remote
  entrust(botId: string, sessionId: string): Promise<BotManagedSession> {
    return this[MANAGED].entrust(botId, sessionId)
  }

  @Remote
  release(botId: string, sessionId: string): Promise<BotManagedSessionsSnapshot> {
    return this[MANAGED].release(botId, sessionId)
  }

  @Remote
  setAnswerer(
    botId: string,
    sessionId: string,
    answerer: BotManagedAnswerer,
  ): Promise<BotManagedSession> {
    return this[MANAGED].setAnswerer(botId, sessionId, answerer)
  }
}

export const BOT_WORKSPACES_REMOTE = "botWorkspaces" satisfies RemoteNamespace

const WORKSPACES = Symbol("botWorkspacesPanel")
const WORKSPACES_CHANGES = Symbol("botWorkspacesChanges")

export class BotWorkspacesRemoteService extends TypertRemoteService implements BotWorkspacesApi {
  [WORKSPACES]: WorkspacesPanel;
  [WORKSPACES_CHANGES]: (listener: () => void) => () => void

  constructor(
    ctx: Context,
    panel: WorkspacesPanel,
    subscribe: (listener: () => void) => () => void,
  ) {
    super(ctx, BOT_WORKSPACES_REMOTE)
    this[WORKSPACES] = panel
    this[WORKSPACES_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotWorkspacesSnapshot> {
    const panel = this[WORKSPACES]
    yield* watchStream(() => panel.snapshot(), this[WORKSPACES_CHANGES], signal)
  }

  @Remote
  options(): Promise<BotWorkspaceOptions> {
    return this[WORKSPACES].options()
  }

  @Remote
  grant(
    botId: string,
    workspaceId: string,
    settings: BotWorkspaceSettings,
  ): Promise<BotWorkspaceGrant> {
    return this[WORKSPACES].grant(botId, workspaceId, settings)
  }

  @Remote
  configure(
    botId: string,
    workspaceId: string,
    change: BotWorkspaceSettingsChange,
  ): Promise<BotWorkspaceGrant> {
    return this[WORKSPACES].configure(botId, workspaceId, change)
  }

  @Remote
  revoke(botId: string, workspaceId: string): Promise<BotWorkspacesSnapshot> {
    return this[WORKSPACES].revoke(botId, workspaceId)
  }
}

export const BOT_MAINS_REMOTE = "botMains" satisfies RemoteNamespace

const MAINS = Symbol("botMainPanel")
const MAINS_CHANGES = Symbol("botMainChanges")

export class BotMainsRemoteService extends TypertRemoteService implements BotMainsApi {
  [MAINS]: MainPanel;
  [MAINS_CHANGES]: (listener: () => void) => () => void

  constructor(ctx: Context, panel: MainPanel, subscribe: (listener: () => void) => () => void) {
    super(ctx, BOT_MAINS_REMOTE)
    this[MAINS] = panel
    this[MAINS_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watchDefaults(signal?: AbortSignal): AsyncIterable<MainRotationSettings> {
    const panel = this[MAINS]
    yield* watchStream(() => panel.defaults(), this[MAINS_CHANGES], signal)
  }

  @Remote
  setDefaults(settings: MainRotationSettings): Promise<MainRotationSettings> {
    return this[MAINS].setDefaults(settings)
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotMainsView> {
    const panel = this[MAINS]
    panel.view(botId)
    yield* watchStream(() => panel.view(botId), this[MAINS_CHANGES], signal)
  }

  @Remote
  configure(botId: string, override: MainRotationOverride): Promise<BotMainsView> {
    return this[MAINS].configure(botId, override)
  }

  @Remote
  startNew(botId: string): Promise<MainRotationOutcome> {
    return this[MAINS].startNew(botId)
  }
}

export const BOT_HEARTBEAT_REMOTE = "botHeartbeat" satisfies RemoteNamespace

const HEARTBEAT = Symbol("botHeartbeatPanel")
const HEARTBEAT_CHANGES = Symbol("botHeartbeatChanges")

export class BotHeartbeatRemoteService extends TypertRemoteService implements BotHeartbeatApi {
  [HEARTBEAT]: HeartbeatPanel;
  [HEARTBEAT_CHANGES]: (listener: () => void) => () => void

  constructor(
    ctx: Context,
    panel: HeartbeatPanel,
    subscribe: (listener: () => void) => () => void,
  ) {
    super(ctx, BOT_HEARTBEAT_REMOTE)
    this[HEARTBEAT] = panel
    this[HEARTBEAT_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotHeartbeatView> {
    const panel = this[HEARTBEAT]
    panel.view(botId)
    yield* watchStream(() => panel.view(botId), this[HEARTBEAT_CHANGES], signal)
  }

  @Remote
  configure(botId: string, settings: HeartbeatSettings): Promise<BotHeartbeatView> {
    return this[HEARTBEAT].configure(botId, settings)
  }
}

export const BOT_INBOX_REMOTE = "botInbox" satisfies RemoteNamespace

const INBOX = Symbol("botInboxDeliveries")

export class BotInboxRemoteService extends TypertRemoteService implements BotInboxApi {
  [INBOX]: InboxDeliveries

  constructor(ctx: Context, deliveries: InboxDeliveries) {
    super(ctx, BOT_INBOX_REMOTE)
    this[INBOX] = deliveries
  }

  @Remote
  delivery(botId: string, entryId: string): Promise<ConnectorEventDelivery | undefined> {
    return this[INBOX].find(botId, entryId)
  }

  @Remote
  async setDelivery(
    botId: string,
    entryId: string,
    delivery: ConnectorEventDelivery,
  ): Promise<ConnectorEventDelivery> {
    await this[INBOX].set(botId, entryId, delivery)
    return this[INBOX].of(botId, entryId)
  }
}

export const BOT_MAIN_VIEW_REMOTE = "botMainView" satisfies RemoteNamespace

const MAIN_VIEW = Symbol("botMainView")

const unaborted = (signal: AbortSignal | undefined) => signal ?? new AbortController().signal

export class BotMainViewRemoteService extends TypertRemoteService implements BotMainViewApi {
  [MAIN_VIEW]: MainView

  constructor(ctx: Context, view: MainView) {
    super(ctx, BOT_MAIN_VIEW_REMOTE)
    this[MAIN_VIEW] = view
  }

  @Remote({ mode: "stream" })
  async *watch(
    botId: string,
    cursor?: MainTimelineCursor,
    signal?: AbortSignal,
  ): AsyncIterable<MainTimelineFrame> {
    yield* this[MAIN_VIEW].watch(botId, cursor, unaborted(signal))
  }

  @Remote
  page(botId: string, before: MainTimelineCursor, signal?: AbortSignal): Promise<MainTimelinePage> {
    return this[MAIN_VIEW].page(botId, before, unaborted(signal))
  }

  @Remote
  image(
    botId: string,
    sessionId: string,
    attachmentId: string,
    signal?: AbortSignal,
  ): Promise<MainTimelineImageData> {
    return this[MAIN_VIEW].image(botId, sessionId, attachmentId, unaborted(signal))
  }
}

export const BOT_READING_REMOTE = "botReading" satisfies RemoteNamespace

const READING = Symbol("botReading")

export class BotReadingRemoteService extends TypertRemoteService implements BotReadingApi {
  [READING]: ReadingTracker

  constructor(ctx: Context, reading: ReadingTracker) {
    super(ctx, BOT_READING_REMOTE)
    this[READING] = reading
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotReadingSnapshot> {
    yield* this[READING].watch(unaborted(signal))
  }

  @Remote
  acknowledge(botId: string, through: MainTimelinePosition, revision: number): Promise<void> {
    return this[READING].acknowledge(botId, through, revision)
  }

  @Remote
  markRead(botId: string): Promise<void> {
    return this[READING].markRead(botId)
  }

  @Remote
  markUnread(botId: string): Promise<void> {
    return this[READING].markUnread(botId)
  }
}

export const BOT_MAIN_INPUT_REMOTE = "botMainInput" satisfies RemoteNamespace

const MAIN_INPUT = Symbol("botMainInput")
const MAIN_INPUT_CHANGES = Symbol("botMainInputChanges")

export class BotMainInputRemoteService extends TypertRemoteService implements BotMainInputApi {
  [MAIN_INPUT]: MainInputPanel;
  [MAIN_INPUT_CHANGES]: (listener: () => void) => () => void

  constructor(
    ctx: Context,
    panel: MainInputPanel,
    subscribe: (listener: () => void) => () => void,
  ) {
    super(ctx, BOT_MAIN_INPUT_REMOTE)
    this[MAIN_INPUT] = panel
    this[MAIN_INPUT_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<MainInputState> {
    const panel = this[MAIN_INPUT]
    const caller = this.ctx.invocation?.peer.principal
    panel.state(caller, botId)
    yield* watchStream(() => panel.state(caller, botId), this[MAIN_INPUT_CHANGES], signal)
  }

  @Remote
  async stage(botId: string, request: MainStageRequest): Promise<MainStageResult> {
    return this[MAIN_INPUT].stage(this.ctx.invocation?.peer.principal, botId, request)
  }

  @Remote
  async append(
    botId: string,
    attachmentId: string,
    offset: number,
    data: string,
  ): Promise<MainAppendResult> {
    return this[MAIN_INPUT].append(
      this.ctx.invocation?.peer.principal,
      botId,
      attachmentId,
      offset,
      data,
    )
  }

  @Remote
  async discard(botId: string, attachmentId: string): Promise<{ readonly discarded: boolean }> {
    return {
      discarded: this[MAIN_INPUT].discard(this.ctx.invocation?.peer.principal, botId, attachmentId),
    }
  }

  @Remote
  send(botId: string, submission: MainInputSubmission): Promise<MainSendResult> {
    return this[MAIN_INPUT].send(this.ctx.invocation?.peer.principal, botId, submission)
  }

  @Remote
  stop(botId: string, requestId: string): Promise<MainStopResult> {
    return this[MAIN_INPUT].stop(this.ctx.invocation?.peer.principal, botId, requestId)
  }

  @Remote
  readPending(botId: string, itemId: string): Promise<MainPendingResult> {
    return this[MAIN_INPUT].readPending(this.ctx.invocation?.peer.principal, botId, itemId)
  }

  @Remote
  discardPending(botId: string, itemId: string): Promise<MainPendingResult> {
    return this[MAIN_INPUT].discardPending(this.ctx.invocation?.peer.principal, botId, itemId)
  }
}

export const BOT_SKILLS_REMOTE = "botSkills" satisfies RemoteNamespace

const SKILLS = Symbol("botSkillPanel")

export class BotSkillsRemoteService extends TypertRemoteService implements BotSkillsApi {
  [SKILLS]: SkillPanel

  constructor(ctx: Context, panel: SkillPanel) {
    super(ctx, BOT_SKILLS_REMOTE)
    this[SKILLS] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotSkillsView> {
    const panel = this[SKILLS]
    panel.view(botId)
    const unfollow = panel.follow(botId)
    try {
      yield* watchStream(
        () => panel.view(botId),
        (listener) =>
          panel.subscribe((changed) => {
            if (changed === botId) listener()
          }),
        signal,
      )
    } finally {
      unfollow()
    }
  }

  @Remote
  async history(botId: string, name: string): Promise<BotSkillHistory> {
    return this[SKILLS].history(botId, name)
  }

  @Remote
  async version(botId: string, name: string, versionId: string): Promise<SkillVersion> {
    return this[SKILLS].version(botId, name, versionId)
  }

  @Remote
  restoreVersion(botId: string, name: string, versionId: string): Promise<BotSkillHistory> {
    return this[SKILLS].restoreVersion(botId, name, versionId)
  }

  @Remote
  restoreArchived(botId: string, name: string): Promise<BotSkillHistory> {
    return this[SKILLS].restoreArchived(botId, name)
  }

  @Remote
  setReview(botId: string, enabled: boolean): Promise<BotSkillsView> {
    return this[SKILLS].setReview(botId, enabled)
  }

  @Remote
  setCurator(botId: string, enabled: boolean): Promise<BotSkillsView> {
    return this[SKILLS].setCurator(botId, enabled)
  }

  @Remote
  setKeep(botId: string, name: string, keep: boolean): Promise<BotSkillsView> {
    return this[SKILLS].setKeep(botId, name, keep)
  }
}

export const BOT_SETTINGS_REMOTE = "botSettings" satisfies RemoteNamespace

const SETTINGS = Symbol("botSettingsPanel")

export class BotSettingsRemoteService extends TypertRemoteService implements BotSettingsApi {
  [SETTINGS]: SettingsPanel

  constructor(ctx: Context, panel: SettingsPanel) {
    super(ctx, BOT_SETTINGS_REMOTE)
    this[SETTINGS] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotSettingsHistoryView> {
    const panel = this[SETTINGS]
    panel.view(botId)
    const unfollow = panel.follow(botId)
    try {
      yield* watchStream(
        () => panel.view(botId),
        (listener) =>
          panel.subscribe((changed) => {
            if (changed === botId) listener()
          }),
        signal,
      )
    } finally {
      unfollow()
    }
  }

  @Remote
  revert(botId: string, changeId: string): Promise<BotSettingRevertResult> {
    return this[SETTINGS].revert(botId, changeId)
  }
}

export const BOT_NOTES_REMOTE = "botNotes" satisfies RemoteNamespace

const NOTES = Symbol("botNotesPanel")

export class BotNotesRemoteService extends TypertRemoteService implements BotNotesApi {
  [NOTES]: NotesPanel

  constructor(ctx: Context, panel: NotesPanel) {
    super(ctx, BOT_NOTES_REMOTE)
    this[NOTES] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(sessionId: string, signal?: AbortSignal): AsyncIterable<BotNotesStatus> {
    const panel = this[NOTES]
    const botId = panel.botOf(sessionId)
    const unfollow = panel.follow(botId)
    try {
      yield* watchStream(
        () => panel.status(botId),
        (listener) =>
          panel.subscribe((changed) => {
            if (changed === botId) listener()
          }),
        signal,
      )
    } finally {
      unfollow()
    }
  }

  @Remote
  list(sessionId: string, filter?: NoteFilter, signal?: AbortSignal): Promise<NoteListing> {
    return this[NOTES].list(sessionId, filter, signal)
  }

  @Remote
  search(sessionId: string, search: NoteSearch, signal?: AbortSignal): Promise<NoteListing> {
    return this[NOTES].search(sessionId, search, signal)
  }

  @Remote
  read(sessionId: string, noteId: string, signal?: AbortSignal): Promise<NoteDocument> {
    return this[NOTES].read(sessionId, noteId, signal)
  }

  @Remote
  month(sessionId: string, month?: string, signal?: AbortSignal): Promise<NoteMonth> {
    return this[NOTES].month(sessionId, month, signal)
  }
}

export const BOT_ENVIRONMENT_REMOTE = "botEnvironment" satisfies RemoteNamespace

const ENVIRONMENT = Symbol("botEnvironmentPanel")
const ENVIRONMENT_CHANGES = Symbol("botEnvironmentChanges")

export class BotEnvironmentRemoteService extends TypertRemoteService implements BotEnvironmentApi {
  [ENVIRONMENT]: EnvironmentPanel;
  [ENVIRONMENT_CHANGES]: (listener: () => void) => () => void

  constructor(
    ctx: Context,
    panel: EnvironmentPanel,
    subscribe: (listener: () => void) => () => void,
  ) {
    super(ctx, BOT_ENVIRONMENT_REMOTE)
    this[ENVIRONMENT] = panel
    this[ENVIRONMENT_CHANGES] = subscribe
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotEnvironmentView> {
    const panel = this[ENVIRONMENT]
    panel.view(botId)
    void panel.refresh(botId)
    yield* watchStream(() => panel.view(botId), this[ENVIRONMENT_CHANGES], signal)
  }

  @Remote
  configure(botId: string, spec: BotEnvironmentSpec): Promise<BotEnvironmentView> {
    return this[ENVIRONMENT].configure(botId, spec)
  }

  @Remote
  async rebuild(botId: string): Promise<BotEnvironmentView> {
    return this[ENVIRONMENT].rebuild(botId)
  }
}

export const BOT_EXITS_REMOTE = "botExits" satisfies RemoteNamespace

const EXITS = Symbol("botExitsPanel")

export class BotExitsRemoteService extends TypertRemoteService implements BotExitsApi {
  [EXITS]: ExitsPanel

  constructor(ctx: Context, panel: ExitsPanel) {
    super(ctx, BOT_EXITS_REMOTE)
    this[EXITS] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotExitsView> {
    const panel = this[EXITS]
    yield* watchStream(
      () => panel.view(),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  addExit(request: ExitAddRequest): Promise<BotExitsView> {
    return this[EXITS].add(request)
  }

  @Remote
  replaceExitKey(exitId: string, config: string): Promise<BotExitsView> {
    return this[EXITS].replaceKey(exitId, config)
  }

  @Remote
  removeExit(exitId: string): Promise<BotExitsView> {
    return this[EXITS].remove(exitId)
  }

  @Remote
  clearExit(exitId: string): Promise<BotExitsView> {
    return this[EXITS].clear(exitId)
  }

  @Remote
  forgetAbandonedGateways(exitId: string): Promise<BotExitsView> {
    return this[EXITS].forgetAbandoned(exitId)
  }

  @Remote
  retryExitKey(exitId: string): Promise<BotExitsView> {
    return this[EXITS].retryKey(exitId)
  }

  @Remote
  cancelExitKey(exitId: string): Promise<BotExitsView> {
    return this[EXITS].cancelKey(exitId)
  }

  @Remote
  forgetRetiredKey(exitId: string, publicKey: string): Promise<BotExitsView> {
    return this[EXITS].forgetRetired(exitId, publicKey)
  }

  @Remote
  rebuildExitGateway(exitId: string): Promise<BotExitsView> {
    return this[EXITS].rebuildGateway(exitId)
  }

  @Remote
  checkExits(): Promise<BotExitsView> {
    return this[EXITS].check()
  }

  @Remote
  setRoute(botId: string, route: BotRoute): Promise<BotExitsView> {
    return this[EXITS].setRoute(botId, route)
  }
}

export const BOT_ENVIRONMENT_HOST_REMOTE = "botEnvironmentHost" satisfies RemoteNamespace

const ENVIRONMENT_HOST = Symbol("botEnvironmentHostPanel")

export class BotEnvironmentHostRemoteService
  extends TypertRemoteService
  implements BotEnvironmentHostApi
{
  [ENVIRONMENT_HOST]: EnvironmentHostPanel

  constructor(ctx: Context, panel: EnvironmentHostPanel) {
    super(ctx, BOT_ENVIRONMENT_HOST_REMOTE)
    this[ENVIRONMENT_HOST] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotEnvironmentHostState> {
    const panel = this[ENVIRONMENT_HOST]
    yield* watchStream(
      () => panel.state(),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  check(): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].check()
  }

  @Remote
  async previewCustom(credential: CustomCredential): Promise<CustomPreview> {
    return this[ENVIRONMENT_HOST].previewCustom(credential)
  }

  @Remote
  connectCustom(request: CustomConnectRequest): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].connectCustom(request)
  }

  @Remote
  setupIdentity(): Promise<SshIdentityView> {
    return this[ENVIRONMENT_HOST].setupIdentity()
  }

  @Remote
  removeSetupIdentity(scope: IdentityRemoval): Promise<SshIdentityView> {
    return this[ENVIRONMENT_HOST].removeSetupIdentity(scope)
  }

  @Remote
  scanHostKey(target: SshTarget, signal?: AbortSignal): Promise<HostKeyScan> {
    return this[ENVIRONMENT_HOST].scanHostKey(target, signal)
  }

  @Remote
  inspectSetup(request: SetupInspectRequest, signal?: AbortSignal): Promise<SetupInspection> {
    return this[ENVIRONMENT_HOST].inspectSetup(request, signal)
  }

  @Remote
  startSetup(request: SetupStartRequest): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].startSetup(request)
  }

  @Remote
  cancelSetup(jobId: string): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].cancelSetup(jobId)
  }

  @Remote
  dismissSetup(jobId: string): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].dismissSetup(jobId)
  }

  @Remote
  investigateSetup(jobId: string): Promise<SetupInvestigation> {
    return this[ENVIRONMENT_HOST].investigateSetup(jobId)
  }

  @Remote
  forget(): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].forget()
  }

  @Remote
  adoptLocal(project: string): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].adoptLocal(project)
  }

  @Remote
  refreshImage(): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].refreshImage()
  }

  @Remote
  startImage(): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].startImage()
  }

  @Remote
  cancelImage(): Promise<BotEnvironmentHostState> {
    return this[ENVIRONMENT_HOST].cancelImage()
  }
}

export const BOT_ONBOARDING_REMOTE = "botOnboarding" satisfies RemoteNamespace

const ONBOARDING = Symbol("botOnboardingPanel")

export class BotOnboardingRemoteService extends TypertRemoteService implements BotOnboardingApi {
  [ONBOARDING]: OnboardingPanel

  constructor(ctx: Context, panel: OnboardingPanel) {
    super(ctx, BOT_ONBOARDING_REMOTE)
    this[ONBOARDING] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotOnboardingView> {
    const panel = this[ONBOARDING]
    yield* watchStream(
      () => panel.view(),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  async createBot(
    input: BotCreateInput,
    channels: readonly BotWelcomeChannelSetup[],
  ): Promise<{ id: string }> {
    try {
      return await this[ONBOARDING].createBot(input, channels)
    } catch (error) {
      throw remoteModelsError(error)
    }
  }

  @Remote
  finishWelcome(): Promise<BotOnboardingView> {
    return this[ONBOARDING].finishWelcome()
  }

  @Remote
  acknowledgeReleaseNotes(version: string): Promise<BotOnboardingView> {
    return this[ONBOARDING].acknowledgeReleaseNotes(version)
  }
}

export const BOT_VAULTS_REMOTE = "botVaults" satisfies RemoteNamespace

const VAULTS = Symbol("botVaultPanel")

export class BotVaultsRemoteService extends TypertRemoteService implements BotVaultsApi {
  [VAULTS]: VaultPanel

  constructor(ctx: Context, panel: VaultPanel) {
    super(ctx, BOT_VAULTS_REMOTE)
    this[VAULTS] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotVaultsSnapshot> {
    const panel = this[VAULTS]
    const caller = this.ctx.invocation?.peer.principal
    panel.snapshot(caller)
    yield* watchStream(
      () => panel.snapshot(caller),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  addAccount(request: VaultAccountRequest): Promise<VaultAccountView> {
    return this[VAULTS].addAccount(this.ctx.invocation?.peer.principal, request)
  }

  @Remote
  renameAccount(accountId: string, label: string): Promise<VaultAccountView> {
    return this[VAULTS].renameAccount(this.ctx.invocation?.peer.principal, accountId, label)
  }

  @Remote
  removeAccount(accountId: string): Promise<{ readonly removedGrants: number }> {
    return this[VAULTS].removeAccount(this.ctx.invocation?.peer.principal, accountId)
  }

  @Remote
  listItems(accountId: string, query: string): Promise<readonly VaultItemView[]> {
    return this[VAULTS].listItems(this.ctx.invocation?.peer.principal, accountId, query)
  }

  @Remote({ mode: "stream" })
  async *watchBot(botId: string, signal?: AbortSignal): AsyncIterable<BotVaultView> {
    const panel = this[VAULTS]
    const caller = this.ctx.invocation?.peer.principal
    panel.bot(caller, botId)
    void panel.refresh(botId)
    yield* watchStream(
      () => panel.bot(caller, botId),
      (listener) => panel.subscribeBot(botId, listener),
      signal,
    )
  }

  @Remote
  grant(botId: string, request: VaultGrantRequest): Promise<VaultGrantView> {
    return this[VAULTS].grant(this.ctx.invocation?.peer.principal, botId, request)
  }

  @Remote
  updateGrant(botId: string, grantId: string, change: VaultGrantChange): Promise<VaultGrantView> {
    return this[VAULTS].updateGrant(this.ctx.invocation?.peer.principal, botId, grantId, change)
  }

  @Remote
  revoke(botId: string, grantId: string): Promise<{ readonly revoked: true }> {
    return this[VAULTS].revoke(this.ctx.invocation?.peer.principal, botId, grantId)
  }

  @Remote
  acknowledgeIncident(botId: string, incidentId: string): Promise<VaultIncidentView> {
    return this[VAULTS].acknowledgeIncident(this.ctx.invocation?.peer.principal, botId, incidentId)
  }
}

export const BOT_INQUIRIES_REMOTE = "botInquiries" satisfies RemoteNamespace

const INQUIRIES = Symbol("botInquiries")

export class BotInquiriesRemoteService extends TypertRemoteService implements BotInquiriesApi {
  [INQUIRIES]: InquiryAnswers

  constructor(ctx: Context, answers: InquiryAnswers) {
    super(ctx, BOT_INQUIRIES_REMOTE)
    this[INQUIRIES] = answers
  }

  @Remote({ mode: "stream" })
  async *watch(botId: string, signal?: AbortSignal): AsyncIterable<BotInquiriesSnapshot> {
    const answers = this[INQUIRIES]
    yield* watchStream(
      () => ({ botId, inquiries: answers.views(botId) }),
      (listener) => answers.changes(listener),
      signal,
    )
  }

  @Remote({ mode: "stream" })
  async *watchWaiting(signal?: AbortSignal): AsyncIterable<InquiryWaitingSnapshot> {
    const answers = this[INQUIRIES]
    yield* watchStream(
      () => ({ waiting: answers.waiting() }),
      (listener) => answers.changes(listener),
      signal,
    )
  }

  @Remote
  answer(botId: string, inquiryId: string, choice: string): Promise<InquiryAnswerResult> {
    return this[INQUIRIES].fromWeb(this.ctx.invocation?.peer.principal, botId, inquiryId, choice)
  }
}

export const BOT_GROUPS_REMOTE = "botGroups" satisfies RemoteNamespace

const GROUPS = Symbol("botGroupsPanel")

export class BotGroupsRemoteService extends TypertRemoteService implements BotGroupsApi {
  [GROUPS]: PeerPanel

  constructor(ctx: Context, panel: PeerPanel) {
    super(ctx, BOT_GROUPS_REMOTE)
    this[GROUPS] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotGroupsSnapshot> {
    const panel = this[GROUPS]
    const caller = this.ctx.invocation?.peer.principal
    panel.snapshot(caller)
    yield* watchStream(
      () => panel.snapshot(caller),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  async messages(
    groupId: string,
    before: string | undefined,
    signal?: AbortSignal,
  ): Promise<BotPeerMessagePage> {
    return this[GROUPS].messages(this.ctx.invocation?.peer.principal, groupId, before, signal)
  }

  @Remote
  create(input: BotGroupInput): Promise<BotGroupView> {
    return this[GROUPS].create(this.ctx.invocation?.peer.principal, input)
  }

  @Remote
  update(groupId: string, change: BotGroupChange): Promise<BotGroupView> {
    return this[GROUPS].update(this.ctx.invocation?.peer.principal, groupId, change)
  }

  @Remote
  deleteGroup(groupId: string): Promise<BotGroupsSnapshot> {
    return this[GROUPS].deleteGroup(this.ctx.invocation?.peer.principal, groupId)
  }

  @Remote
  join(groupId: string, botId: string, join: BotGroupJoin): Promise<BotGroupView> {
    return this[GROUPS].join(this.ctx.invocation?.peer.principal, groupId, botId, join)
  }

  @Remote
  leave(botId: string): Promise<BotGroupsSnapshot> {
    return this[GROUPS].leave(this.ctx.invocation?.peer.principal, botId)
  }

  @Remote
  setRole(botId: string, role: string): Promise<BotGroupView> {
    return this[GROUPS].setRole(this.ctx.invocation?.peer.principal, botId, role)
  }

  @Remote
  setPaused(groupId: string, paused: boolean): Promise<BotGroupView> {
    return this[GROUPS].setPaused(this.ctx.invocation?.peer.principal, groupId, paused)
  }
}

export const BOT_SPACES_REMOTE = "botSpaces" satisfies RemoteNamespace

const SPACES = Symbol("botSpacesPanel")

export class BotSpacesRemoteService extends TypertRemoteService implements BotSpacesApi {
  [SPACES]: SpacesPanel

  constructor(ctx: Context, panel: SpacesPanel) {
    super(ctx, BOT_SPACES_REMOTE)
    this[SPACES] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotSpacesView> {
    const panel = this[SPACES]
    const caller = this.ctx.invocation?.peer.principal
    panel.view(caller)
    yield* watchStream(
      () => panel.view(caller),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  frame(spaceId: string): Promise<BotSpaceFrame> {
    return this[SPACES].frame(this.ctx.invocation?.peer.principal, spaceId)
  }

  @Remote
  setSource(spaceId: string, source: BotSpaceSourceRequest): Promise<BotSpaceView> {
    return this[SPACES].setSource(this.ctx.invocation?.peer.principal, spaceId, source)
  }

  @Remote
  setPinned(spaceId: string, pinned: boolean): Promise<BotSpaceView> {
    return this[SPACES].setPinned(this.ctx.invocation?.peer.principal, spaceId, pinned)
  }

  @Remote
  setVisibility(spaceId: string, visibility: SpaceVisibility): Promise<BotSpaceView> {
    return this[SPACES].setVisibility(this.ctx.invocation?.peer.principal, spaceId, visibility)
  }

  @Remote
  setVisitorWrites(spaceId: string, allowed: boolean): Promise<BotSpaceView> {
    return this[SPACES].setVisitorWrites(this.ctx.invocation?.peer.principal, spaceId, allowed)
  }

  @Remote
  createLink(spaceId: string, request: BotSpaceLinkRequest): Promise<BotSpaceLinkCreated> {
    return this[SPACES].createLink(this.ctx.invocation?.peer.principal, spaceId, request)
  }

  @Remote
  revokeLink(spaceId: string, linkId: string): Promise<BotSpaceView> {
    return this[SPACES].revokeLink(this.ctx.invocation?.peer.principal, spaceId, linkId)
  }

  @Remote
  discard(spaceId: string): Promise<BotSpaceDiscarded> {
    return this[SPACES].discard(this.ctx.invocation?.peer.principal, spaceId)
  }

  @Remote
  setPublicBaseUrl(url: string | null): Promise<BotSpacesSettings> {
    return this[SPACES].setPublicBaseUrl(this.ctx.invocation?.peer.principal, url)
  }
}

export const BOT_FEEDBACK_REMOTE = "botFeedback" satisfies RemoteNamespace

const FEEDBACK = Symbol("botFeedbackPanel")

export class BotFeedbackRemoteService extends TypertRemoteService implements BotFeedbackApi {
  [FEEDBACK]: FeedbackPanel

  constructor(ctx: Context, panel: FeedbackPanel) {
    super(ctx, BOT_FEEDBACK_REMOTE)
    this[FEEDBACK] = panel
  }

  @Remote({ mode: "stream" })
  async *watch(signal?: AbortSignal): AsyncIterable<BotFeedbackView> {
    const panel = this[FEEDBACK]
    const caller = this.ctx.invocation?.peer.principal
    panel.view(caller)
    yield* watchStream(
      () => panel.view(caller),
      (listener) => panel.subscribe(listener),
      signal,
    )
  }

  @Remote
  async report(reportId: string): Promise<FeedbackReportView> {
    return this[FEEDBACK].report(this.ctx.invocation?.peer.principal, reportId)
  }

  @Remote
  setFeatureEnabled(enabled: boolean): Promise<BotFeedbackView> {
    return this[FEEDBACK].setFeatureEnabled(this.ctx.invocation?.peer.principal, enabled)
  }

  @Remote
  setEnabled(botId: string, enabled: boolean): Promise<BotFeedbackView> {
    return this[FEEDBACK].setEnabled(this.ctx.invocation?.peer.principal, botId, enabled)
  }

  @Remote
  setWorkspaceEnabled(workspaceId: string, enabled: boolean): Promise<BotFeedbackView> {
    return this[FEEDBACK].setWorkspaceEnabled(
      this.ctx.invocation?.peer.principal,
      workspaceId,
      enabled,
    )
  }

  @Remote
  setStatus(reportId: string, status: FeedbackStatus): Promise<BotFeedbackView> {
    return this[FEEDBACK].setStatus(this.ctx.invocation?.peer.principal, reportId, status)
  }

  @Remote
  deleteReport(reportId: string): Promise<BotFeedbackView> {
    return this[FEEDBACK].deleteReport(this.ctx.invocation?.peer.principal, reportId)
  }
}

export const BOT_MIGRATION_REMOTE = "botMigration" satisfies RemoteNamespace

export class BotMigrationRemoteService extends TypertRemoteService implements BotMigrationApi {
  readonly migration: MigrationService

  constructor(ctx: Context, migration: MigrationService) {
    super(ctx, BOT_MIGRATION_REMOTE)
    this.migration = migration
  }

  @Remote
  async status(origin: string): Promise<BotMigrationView> {
    return this.migration.view(origin)
  }

  @Remote({ mode: "stream" })
  async *watch(origin: string, signal?: AbortSignal): AsyncIterable<BotMigrationView> {
    yield* watchStream(
      () => this.migration.view(origin),
      (listener) => this.migration.subscribe(listener),
      signal,
    )
  }
}

export const REMOTE_SERVICES = {
  bots: BotsRemoteService,
  botFiles: BotFilesRemoteService,
  botChannels: BotChannelsRemoteService,
  botInteractions: BotInteractionsRemoteService,
  botConnectorActions: BotConnectorActionsRemoteService,
  botMigration: BotMigrationRemoteService,
  botConnectorStreams: BotConnectorStreamsRemoteService,
  botWeb: BotWebRemoteService,
  botManagedSessions: BotManagedSessionsRemoteService,
  botWorkspaces: BotWorkspacesRemoteService,
  botMains: BotMainsRemoteService,
  botHeartbeat: BotHeartbeatRemoteService,
  botInbox: BotInboxRemoteService,
  botMainView: BotMainViewRemoteService,
  botReading: BotReadingRemoteService,
  botMainInput: BotMainInputRemoteService,
  botSkills: BotSkillsRemoteService,
  botSettings: BotSettingsRemoteService,
  botNotes: BotNotesRemoteService,
  botEnvironment: BotEnvironmentRemoteService,
  botEnvironmentHost: BotEnvironmentHostRemoteService,
  botExits: BotExitsRemoteService,
  botOnboarding: BotOnboardingRemoteService,
  botVaults: BotVaultsRemoteService,
  botInquiries: BotInquiriesRemoteService,
  botGroups: BotGroupsRemoteService,
  botSpaces: BotSpacesRemoteService,
  botFeedback: BotFeedbackRemoteService,
} as const satisfies {
  readonly [Namespace in RemoteNamespace]: new (
    ...args: never[]
  ) => TypertRemoteService
}
