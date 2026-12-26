import { createHash, createHmac, hkdfSync, randomBytes, randomUUID, scrypt } from "node:crypto"
import { createReadStream } from "node:fs"
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises"
import type { IncomingMessage, ServerResponse } from "node:http"
import { join } from "node:path"
import { type Duplex, Readable } from "node:stream"
import type { Context } from "@deepseek-ai/cordis"
import { installModelSelection } from "@deepseek-ai/dsh-agent"
import dshManifest from "@deepseek-ai/dsh-agent/package.json" with { type: "json" }
import { createUserMessage, type UserMessage } from "@deepseek-ai/dsh-llm"
import type { SandboxExecutionPolicy, SandboxProvider } from "@deepseek-ai/dsh-sandbox"
import { setSandboxMode } from "@deepseek-ai/dsh-sandbox-policy"
import type { SessionEvent } from "@deepseek-ai/dsh-session"
import type { SubprocessRuntime } from "@deepseek-ai/dsh-subprocess"
import type { ToolExecution } from "@deepseek-ai/dsh-tools"
import { setApprovalPolicy } from "@deepseek-ai/dsh-user-approval"
import z from "@deepseek-ai/schemastery"
import manifest from "../package.json"
import { agentTools } from "./agent-tools"
import type { BotPresetChange } from "./contract"
import { createAccountReconciler } from "./host/channels/accounts"
import { createChannelCatalog } from "./host/channels/catalog"
import { createCommandRunner } from "./host/channels/commands"
import type { ConversationDeps } from "./host/channels/conversation"
import type { MainDeliveryDeps } from "./host/channels/delivery"
import {
  CHANNELS_DOMAIN,
  type ChannelRecord,
  type SharedChannelRecord,
} from "./host/channels/domain"
import {
  type AssistantMessageData,
  createMainFeed,
  type SessionEventLike,
} from "./host/channels/feed"
import { createHeldReplies } from "./host/channels/held-replies"
import { createChannelHub } from "./host/channels/hub"
import {
  composePrompt,
  type ImageLimits,
  type PromptPart,
  planAttachments,
} from "./host/channels/inbound"
import { INBOX_DIRECTORY } from "./host/channels/inbox"
import {
  createShellInboxWriter,
  type EnvironmentWriteSubprocess,
} from "./host/channels/inbox-shell"
import { createInitialChannels, createInitialChannelsGate } from "./host/channels/initial"
import { createMainOrigins } from "./host/channels/origins"
import { createChannelOutlets } from "./host/channels/outlets"
import { ownersOf } from "./host/channels/owners"
import { createChannelPanel } from "./host/channels/panel"
import { createPresentedFiles } from "./host/channels/presented"
import { createPresentedDelivery } from "./host/channels/presented-delivery"
import { createProfileRenderer } from "./host/channels/profile/render"
import { createSharpRasterizer } from "./host/channels/profile/sharp"
import { createProfileSync } from "./host/channels/profile/sync"
import { createReplyRouting } from "./host/channels/routing"
import { createChannelSequence } from "./host/channels/sequence"
import { createChannelSettings } from "./host/channels/settings"
import { createSharedChannelPanel } from "./host/channels/shared-panel"
import { createSharedSettings } from "./host/channels/shared-settings"
import { createTurnSilence, turnBoundaryOf } from "./host/channels/silence"
import { createSilencer, STAY_SILENT_SESSIONS } from "./host/channels/stay-silent"
import {
  createUndeliveredStore,
  UNDELIVERED_DOMAIN,
  type UndeliveredRecord,
} from "./host/channels/undelivered"
import {
  type CredentialRecords,
  createSecretVault,
  createSharedSecretVault,
} from "./host/channels/vault"
import { cleanupBotSessions } from "./host/cleanup"
import { createConnectionAccess } from "./host/connections/access"
import { createConnectorAccounts } from "./host/connections/accounts"
import { CALLBACK_HEADERS, callbackPage } from "./host/connections/callback-page"
import { createOAuthClients } from "./host/connections/clients"
import { createSignInCompletion } from "./host/connections/complete-signin"
import type { CredentialFetch } from "./host/connections/credential-http"
import {
  createCredentialRecords,
  createSecretValueRecords,
} from "./host/connections/credential-records"
import { createCredentialSignIn } from "./host/connections/credential-signin"
import {
  type ClientRecord,
  CONNECTIONS_DOMAIN,
  type GrantRecord,
  type RemovalRecord,
  type StoredConnectionRecord,
  type WorkspaceConnectionGrantRecord,
} from "./host/connections/domain"
import { createConnectionForget } from "./host/connections/forget"
import { createManagedSignIns } from "./host/connections/managed-signin"
import { createManagedStatus } from "./host/connections/managed-status"
import type { OAuthFetch } from "./host/connections/oauth"
import { createOAuthSignIn } from "./host/connections/oauth-signin"
import { createConnectionOpener } from "./host/connections/open"
import { createConnectionPanel } from "./host/connections/panel"
import { createConnectionProviders } from "./host/connections/providers"
import { createConnectionRemovals } from "./host/connections/removals"
import { createSecretSignIn } from "./host/connections/secret-signin"
import { createConnectionServices } from "./host/connections/services"
import { openConnectionStore } from "./host/connections/store"
import { createConnectionTokens } from "./host/connections/tokens"
import { type ConnectionCredentialRecords, createConnectionVault } from "./host/connections/vault"
import { createConnectorApprovals } from "./host/connectors/approvals"
import { createConnectorAttachments } from "./host/connectors/attachments"
import { type ConnectorCaller, createConnectorsBackend } from "./host/connectors/backend"
import { createConnectorBroker } from "./host/connectors/broker"
import { createConnectorCatalog } from "./host/connectors/catalog"
import { createCreationConnectors } from "./host/connectors/creation"
import { createDeadlines } from "./host/connectors/deadlines"
import {
  CONNECTORS_DOMAIN,
  type PermissionRecord,
  type SettingsRecord,
  type WorkspacePermissionRecord,
  type WorkspaceSettingsRecord,
} from "./host/connectors/domain"
import { type ConnectorSubprocess, createConnectorEnvironment } from "./host/connectors/environment"
import { createExclusiveRuns } from "./host/connectors/exclusive"
import { createRunImages, type ImageServices } from "./host/connectors/images"
import { createConnectorLedger } from "./host/connectors/ledger"
import { environmentNeeds } from "./host/connectors/needs"
import { createConnectorPanel } from "./host/connectors/panel"
import { createConnectorPermissions } from "./host/connectors/permissions"
import { createConnectorReadiness, type EnvironmentState } from "./host/connectors/readiness"
import { operatedRequirement } from "./host/connectors/requirements"
import { createConnectorRuns } from "./host/connectors/runs"
import { createConnectorSettings } from "./host/connectors/settings"
import { createConnectorStatuses } from "./host/connectors/statuses"
import { createConnectorStreams } from "./host/connectors/streams"
import { connectorToolOffers, createConnectorToolSurface } from "./host/connectors/tools"
import {
  CONVERSATION_TOOL_OFFERS,
  createBotConversations,
} from "./host/conversations/bot-conversations"
import type { SessionLog, LoggedEvent as SessionLogEvent } from "./host/conversations/history"
import { ownerConversations } from "./host/conversations/sources"
import { createConversationTools, type SessionLogReader } from "./host/conversations/tools"
import {
  BOTS_DOMAIN,
  type BotSessionRecord,
  INITIAL_NOTES_VERSION,
  mainOnBotPreset,
  parseOverlay,
  type SessionMembership,
  WORKSPACE_FILES_VERSION,
} from "./host/domain"
import { createEnvironmentKeeper } from "./host/environment"
import { createEnvironmentHostPanel } from "./host/environment-host/panel"
import {
  ENVIRONMENT_SPECS_DOMAIN,
  type EnvironmentSpecRecord,
} from "./host/environment-spec/domain"
import { createInitialSpecs } from "./host/environment-spec/initial"
import { createEnvironmentPanel } from "./host/environment-spec/panel"
import { createEnvironmentSpecStore } from "./host/environment-spec/store"
import { createEventDelivery } from "./host/events/delivery"
import { type CursorRecord, EVENTS_DOMAIN, type EventRecord } from "./host/events/domain"
import { createEventPoller } from "./host/events/poller"
import { createEventStore } from "./host/events/store"
import { createConnectorOwnTools } from "./host/events/tools"
import { visibleEvents } from "./host/events/visibility"
import { createFeedbackDesk } from "./host/feedback/desk"
import { registerFeedbackDesk } from "./host/feedback/desk-tool"
import {
  FEEDBACK_DOMAIN,
  type FeedbackFeatureRecord,
  type FeedbackReportRecord,
  type FeedbackSettingsRecord,
  type FeedbackWorkspaceRecord,
} from "./host/feedback/domain"
import { createFeedbackPanel } from "./host/feedback/panel"
import { createFeedbackStore } from "./host/feedback/store"
import { feedbackActive } from "./host/feedback/switches"
import { createFeedbackTool } from "./host/feedback/tool"
import {
  createBotFiles,
  createEnvironmentFilesKeeper,
  DEFAULT_FILES_LIMITS,
  type EnvironmentFileSystem,
  type EnvironmentSubprocess,
} from "./host/files"
import type { HeartbeatFileRead, HeartbeatWaiting } from "./host/heartbeat/decide"
import { HEARTBEATS_DOMAIN, type HeartbeatSettingsRecord } from "./host/heartbeat/domain"
import { HEARTBEAT_FILE, readHeartbeatFile } from "./host/heartbeat/file"
import { createHeartbeats } from "./host/heartbeat/heartbeats"
import { createHeartbeatPanel } from "./host/heartbeat/panel"
import { createHeartbeatStore } from "./host/heartbeat/store"
import { createAnsweredQuestions } from "./host/interactions/answered"
import { createApprovalAnswerer, createQuestionAnswerer } from "./host/interactions/answerers"
import { createInteractionBoard, type InteractionPlace } from "./host/interactions/board"
import { createQuestionCalls } from "./host/interactions/calls"
import { createContinuedQuestions } from "./host/interactions/continued"
import { ANSWERS_DOMAIN, type AnswerInput, type StoredAnswers } from "./host/interactions/domain"
import type {
  DshApprovalOutcome,
  DshApprovalRequest,
  DshPendingQuestion,
  DshQuestionAnswer,
  DshQuestionRequest,
} from "./host/interactions/dsh"
import { createOwnerApprovals } from "./host/interactions/owner-approval"
import { createInteractionPanel } from "./host/interactions/panel"
import { createBotLifecycle } from "./host/lifecycle"
import { createMainGuard, greetingText, waitForEnvironment } from "./host/main"
import { createMainInputPanel, webAttachmentCapability } from "./host/main-input/panel"
import { createInputStaging } from "./host/main-input/staging"
import { createMainView, type MainImageRef } from "./host/main-view/panel"
import { createCompactorKeeper } from "./host/mains/compactors"
import { createMainController } from "./host/mains/controller"
import {
  MAINS_DOMAIN,
  type MainActivityRecord,
  type StoredMainOverride,
  type StoredMainSettings,
} from "./host/mains/domain"
import { countCompactions, type LoggedEvent, usagePercentOf } from "./host/mains/log"
import { createMainPanel } from "./host/mains/panel"
import { createMainPreparations } from "./host/mains/preparations"
import { openMainStore } from "./host/mains/store"
import { createMaintenanceTurns } from "./host/mains/turns"
import { createWorkspaceGate, WORKSPACE_APPROVAL_SUBJECT } from "./host/managed/approval"
import { WORKSPACE_ALLOW_ONCE, WORKSPACE_OWNER_ONLY } from "./host/managed/approval-texts"
import { createApprovedTurns } from "./host/managed/approved-turns"
import {
  MANAGED_SESSIONS_DOMAIN,
  type ManagedSessionRecord,
  type RelayRecord,
  type WorkspaceGrantRecord,
} from "./host/managed/domain"
import {
  type WorkspaceDirectory,
  type WorkspacePlace,
  workspacePlacesOf,
} from "./host/managed/dsh-workspaces"
import { createManagedFollow } from "./host/managed/follow"
import { createMainForks } from "./host/managed/forks"
import { createWorkspaceGrants } from "./host/managed/grants"
import { createGrantStore } from "./host/managed/grants-store"
import type { SessionNoticeEvent } from "./host/managed/notice"
import type { ObservedPressure } from "./host/managed/observed"
import { SESSION_COMMANDS } from "./host/managed/operations"
import { type PermissionCatalog, workspaceOptions } from "./host/managed/options"
import { createManagedPanel } from "./host/managed/panel"
import { createSessionSources } from "./host/managed/reading"
import { sessionMessages } from "./host/managed/session-messages"
import { createManagedSessions } from "./host/managed/sessions"
import { createManagedStore } from "./host/managed/store"
import { createManagedTeller } from "./host/managed/teller"
import {
  createManagedTools,
  SESSION_TOOL_OFFERS,
  SESSION_TOOL_SESSIONS,
} from "./host/managed/tools"
import { turnsTracked } from "./host/managed/turn-origin"
import { createManagedWaits } from "./host/managed/waits"
import { createWorkspaceSessions } from "./host/managed/workspace-session"
import { createWorkspacesPanel } from "./host/managed/workspaces-panel"
import { createMcpServersProvider } from "./host/mcp-servers"
import { createModelCatalog, type LlmRegistry } from "./host/models/catalog"
import { type BotModelsRecord, MODELS_DOMAIN } from "./host/models/domain"
import { createMainModelApplier } from "./host/models/main"
import { createBotModels, type SessionModel } from "./host/models/models"
import { createModelPanel } from "./host/models/panel"
import { createBotModelStore } from "./host/models/store"
import { createBotNotes } from "./host/notes/bot-notes"
import { createMemoryFlush } from "./host/notes/flush"
import { uuidv7 } from "./host/notes/ids"
import { createInitialNotes } from "./host/notes/initial"
import type { NotesFileSystem, NotesPlace } from "./host/notes/notebook"
import { createNotesPanel } from "./host/notes/panel"
import { createNoteTools } from "./host/notes/tools"
import { createNoticeDelivery, type NoticeAgent, type NoticeMessage } from "./host/notices/delivery"
import { NOTICES_DOMAIN, type NoticeRecord } from "./host/notices/domain"
import { createNoticeOutbox, type PeerNoticeOrigin } from "./host/notices/outbox"
import { wireHostNotifyMute } from "./host/notify-mute"
import { createWelcomeChannels } from "./host/onboarding/channels"
import { ONBOARDING_DOMAIN, type OnboardingRecord } from "./host/onboarding/domain"
import { followWelcomeBot } from "./host/onboarding/follow"
import { createReleaseNotesKeeper } from "./host/onboarding/notes"
import { createOnboardingPanel } from "./host/onboarding/panel"
import { fetchDueNotes } from "./host/onboarding/releases"
import { releaseSourceOf } from "./host/onboarding/source"
import { openOnboardingStore } from "./host/onboarding/store"
import { acknowledging } from "./host/onboarding/welcome"
import { createBotAccessPolicy } from "./host/operator/access"
import { createAttachmentReader } from "./host/operator/attachments"
import type { OperatorAttachment } from "./host/operator/contract"
import { createKnownDescendants } from "./host/operator/descendants"
import type {
  DshAccessPolicy,
  DshFileUploads,
  DshInvokeRequest,
  DshPeer,
} from "./host/operator/dsh"
import { createSessionFetch } from "./host/operator/fetch"
import { createShellInboxUploader } from "./host/operator/inbox"
import { createBotPeers } from "./host/operator/peers"
import type { BotPrincipal } from "./host/operator/principal"
import { createSessionOps } from "./host/operator/session-ops"
import { createPeerDelivery } from "./host/peers/delivery"
import {
  PEERS_DOMAIN,
  type PeerGroupRecord,
  type PeerMemberRecord,
  type PeerMessageRecord,
} from "./host/peers/domain"
import { createPeerGroups, type PeerBot } from "./host/peers/groups"
import { peerMachineOf } from "./host/peers/machine"
import { peerOriginOf } from "./host/peers/origin"
import { createPeerPairPauses } from "./host/peers/pair-pauses"
import { createPeerPanel } from "./host/peers/panel"
import {
  createPeerSend,
  PEER_TOOL_OFFERS,
  PEER_TOOL_SESSIONS,
  type PeerNotices,
} from "./host/peers/send"
import { createPeerStore } from "./host/peers/store"
import { createBotPermissions, type PermissionPresets } from "./host/permission"
import { createSessionPreparations } from "./host/preparations"
import { createTemplateCatalog } from "./host/preset/catalog"
import { pluginNamesOf } from "./host/preset/compose"
import { createPresetConfigurator, PresetConfigurationError } from "./host/preset/configure"
import { defaultTemplate } from "./host/preset/default-template"
import { botOfIdentity, botOfPresetId, createSessionIdentity } from "./host/preset/identity"
import { createIsolation, type ToolEntry } from "./host/preset/isolation"
import { createPlacementKeeper } from "./host/preset/placement"
import { createPresetRealizer } from "./host/preset/realize"
import { BotPresetNotReadyError, createBotSessions } from "./host/preset/session"
import type { ComposedPreset, WebComposition } from "./host/preset/types"
import { createPromptFacts } from "./host/prompt/facts"
import {
  createSessionCaller,
  type SessionKindDeps,
  sessionKindOf,
} from "./host/prompt/session-kind"
import {
  type BotTable,
  createBotRegistry,
  migrateToolExecutions,
  toolExecutionOf,
} from "./host/registry"
import {
  BotChannelsRemoteService,
  BotConnectionsRemoteService,
  BotConnectorActionsRemoteService,
  BotConnectorStreamsRemoteService,
  BotConnectorsRemoteService,
  BotEnvironmentHostRemoteService,
  BotEnvironmentRemoteService,
  BotFeedbackRemoteService,
  BotFilesRemoteService,
  BotGroupsRemoteService,
  BotHeartbeatRemoteService,
  BotInteractionsRemoteService,
  BotMainInputRemoteService,
  BotMainsRemoteService,
  BotMainViewRemoteService,
  BotManagedSessionsRemoteService,
  BotMcpServersRemoteService,
  BotNotesRemoteService,
  BotOnboardingRemoteService,
  BotSendersRemoteService,
  BotSettingsRemoteService,
  BotSkillsRemoteService,
  BotSpacesRemoteService,
  BotsRemoteService,
  BotVaultsRemoteService,
  BotWebRemoteService,
  BotWorkspacesRemoteService,
  WorkspaceConnectorsRemoteService,
} from "./host/remote"
import { registerRemoteContract, type TypertRegistry } from "./host/remote-contract"
import { createCheckRunner } from "./host/schedule/check"
import { type JobRecord, type RunRecord, SCHEDULES_DOMAIN } from "./host/schedule/domain"
import { isArmed } from "./host/schedule/jobs"
import { createScheduleRunner } from "./host/schedule/runner"
import { createScheduler } from "./host/schedule/scheduler"
import { createScheduleStore } from "./host/schedule/store"
import { canonicalTimezone } from "./host/schedule/timing"
import {
  createScheduleTools,
  SCHEDULE_TOOL_OFFERS,
  type ScheduleCaller,
} from "./host/schedule/tools"
import { createSenderAnswers } from "./host/senders/answers"
import {
  SENDERS_DOMAIN,
  type SenderInquiryRecord,
  type SenderMigrationRecord,
  type SenderPolicyRecord,
} from "./host/senders/domain"
import { createSenderPanel } from "./host/senders/panel"
import { createSenderPolicies } from "./host/senders/policies"
import { createSenderStore } from "./host/senders/store"
import type { SessionLink } from "./host/session-root"
import { createSettingsApprovals } from "./host/settings/approval"
import { channelAreas } from "./host/settings/areas/channels"
import { BOT_SETTINGS_PLACE, placeIn } from "./host/settings/areas/common"
import { connectorAreas } from "./host/settings/areas/connectors"
import { createGeneralArea } from "./host/settings/areas/general"
import { createHeartbeatArea } from "./host/settings/areas/heartbeat"
import { createModelsArea } from "./host/settings/areas/models"
import {
  createEnvironmentArea,
  createLoginsArea,
  createMainsArea,
  createWebArea,
  createWorkspacesArea,
} from "./host/settings/areas/read-only"
import { createSkillsArea } from "./host/settings/areas/skills"
import { createToolsArea } from "./host/settings/areas/tools"
import { type SettingsTurns, settingsTurnOf } from "./host/settings/authority"
import { createSettingsCatalog } from "./host/settings/catalog"
import { SETTINGS_DOMAIN } from "./host/settings/domain"
import { createSettingsPanel } from "./host/settings/panel"
import { createSettingChangeStore } from "./host/settings/store"
import { SETTING_CHANGES_LABEL } from "./host/settings/texts"
import { createSettingsTool, SETTINGS_TOOL_OFFERS } from "./host/settings/tool"
import { createBotSkills, SKILL_TOOL_OFFERS } from "./host/skills/bot-skills"
import { createSkillCuration } from "./host/skills/curation"
import {
  type CuratorCreation,
  createCurationRunner,
  createCuratorSessions,
} from "./host/skills/curation-run"
import {
  SKILLS_DOMAIN,
  type SkillCurationRecord,
  type SkillHistoryRecord,
  type SkillMarkRecord,
  type SkillSettingsRecord,
  type SkillUsageRecord,
} from "./host/skills/domain"
import { onlySkillManage } from "./host/skills/guard"
import type { SkillsFileSystem, SkillsPlace } from "./host/skills/library"
import { createSkillPanel } from "./host/skills/panel"
import { createSkillRetentions, UNUSED_ARCHIVE_REASON } from "./host/skills/retention"
import { createReviewSessions, createSkillReviews } from "./host/skills/review"
import {
  createReviewRunner,
  type ReviewAgentRequest,
  type ReviewSeedEvent,
} from "./host/skills/review-run"
import { type SeededAgentServices, startSeededAgent } from "./host/skills/seeded-agent"
import { createSkillStore } from "./host/skills/store"
import { CURATION_REFUSAL, REVIEW_REFUSAL } from "./host/skills/texts"
import { createSpaceAvatars } from "./host/spaces/avatar"
import { SPACES_DOMAIN } from "./host/spaces/domain"
import { portAnswers as tcpPortAnswers } from "./host/spaces/environment-http"
import type { SpaceWorkspaceFs } from "./host/spaces/manage"
import {
  spaceRequestOf,
  spaceUpgradeAttemptOf,
  writeSpaceResponse,
  writeUpgradeResult,
} from "./host/spaces/node-http"
import { type BotSpaces, openBotSpaces } from "./host/spaces/system"
import {
  ALLOW_WRITES_LABEL,
  LINK_LABEL,
  PUBLISH_LABEL,
  SERVE_LABEL,
  SPACE_TOOL_NAMES,
  SPACE_TOOL_OFFERS,
  type SpaceToolName,
} from "./host/spaces/texts"
import { WRAPPER_SCRIPT } from "./host/spaces/wrapper"
import type { TranscriptMessage } from "./host/spoken-messages"
import { createStorageLifetime, storageClosed, unexpectedFailures } from "./host/storage/lifetime"
import { createToolViewKeeper } from "./host/tools/tool-views"
import { createTurnParties, peerDerived } from "./host/turns/parties"
import { createVaultAccess } from "./host/vaults/access"
import { createVaultAvailability } from "./host/vaults/availability"
import { createVaultChecks } from "./host/vaults/checks"
import {
  VAULTS_DOMAIN,
  type VaultAccountRecord,
  type VaultFingerprintRecord,
  type VaultGrantRecord,
  type VaultIncidentRecord,
  type VaultUseRecord,
} from "./host/vaults/domain"
import { type GuardKeys, ROLLING_HASH_BYTES, rollingHashFrom } from "./host/vaults/fingerprints"
import { createVaultGuard, incidentView } from "./host/vaults/guard"
import { createVaultPanel } from "./host/vaults/panel"
import { createVaultProviders } from "./host/vaults/providers"
import { createVaultRecords, type GuardKeyMaterial } from "./host/vaults/records"
import { createVaultRows } from "./host/vaults/rows"
import { createVaultSessions } from "./host/vaults/sessions"
import { createVaultStore } from "./host/vaults/store"
import { createWebBridge } from "./host/web/bridge"
import { createWebBackendCatalog } from "./host/web/catalog"
import { WEB_DOMAIN, WEB_SETTINGS_KEY } from "./host/web/domain"
import { createWebPanel } from "./host/web/panel"
import { createWebState } from "./host/web/state"
import { openWebSettingsStore } from "./host/web/store"
import { createWebTester } from "./host/web/tester"
import { createWebSecretVault } from "./host/web/vault"
import { createWorkingDirectoryAccess, type EnvironmentFs } from "./host/working-directory"
import {
  createWorkspaceApprovals,
  type WorkspaceApprovalService,
} from "./host/workspace-connectors/approval"
import { createWorkspaceAsk } from "./host/workspace-connectors/ask"
import { workspaceConnectorFiles } from "./host/workspace-connectors/files"
import { createWorkspaceConnectorPanel } from "./host/workspace-connectors/panel"
import { createWorkspaceConnectorRunner } from "./host/workspace-connectors/runner"
import { createWorkspaceConnectorSurface } from "./host/workspace-connectors/surface"
import { registerWorkspaceConnectorTools } from "./host/workspace-connectors/tools"
import { createWorkspaceWriting, type WorkspaceShell } from "./host/workspace-connectors/write"
import { createWorkspaceFiles, type WritableFileSystem } from "./host/workspace-files"
import type {
  BotEnvironmentServices,
  BotSessionKind,
  BotStatusChannel,
  ToolAvailabilitySource,
} from "./internal"
import type { MainTurnPrompt } from "./mains-contract"
import { BotService } from "./service"
import type { BotView } from "./shared/bots"
import { CONNECTION_CALLBACK_PATH, connectionName, signInOriginOf } from "./shared/connections"
import { botSubject, type ConnectorAction, type ConnectorSubject } from "./shared/connectors"
import { sameEnvironmentSpec } from "./shared/environment"
import type { BotInteraction } from "./shared/interactions"
import type { MainInputLimits } from "./shared/main-input"
import type { MainNoticeDetail } from "./shared/main-view"
import { effectiveMainRotation } from "./shared/mains"
import type { BotManagedSession } from "./shared/managed-sessions"
import type { BotModelSelection } from "./shared/models"
import type { ApprovalPolicy, SandboxMode } from "./shared/permission"
import { type BotOverlay, type BotPresetState, botPresetId } from "./shared/preset"
import { type BotSettingChangeRecord, SETTING_CHANGES_KEPT } from "./shared/settings"
import type {
  SpaceAccessRecord,
  SpaceKvRecord,
  SpaceRecord,
  SpaceRevision,
  SpaceSettingsRecord,
} from "./shared/spaces"
import { parseSpaceId, SPACE_ROUTE, SPACE_WS_PATH } from "./shared/spaces"
import type { BotToolExecution } from "./shared/tool-execution"
import type { BotWebSettings } from "./shared/web"
import type { DshWorkspace } from "./shared/workspaces"

export * from "./contract"
export { BOT_COMMANDS } from "./host/channels/capabilities"
export { DEFAULT_FILES_LIMITS } from "./host/files"
export type { BotTable } from "./host/registry"
export { REMOTE_SERVICES } from "./host/remote"
export { HOST_REMOTE_CONTRIBUTION } from "./host/remote-contract"
export { BotService } from "./service"
export type * from "./shared/avatar"
export { BOT_CHARACTERS } from "./shared/avatar"
export type * from "./shared/bots"
export type * from "./shared/channels"
export {
  botSubject,
  CONNECTOR_ACTION_STATES,
  CONNECTOR_PERMISSIONS,
  CONNECTOR_READINESS_STATES,
  CONNECTOR_SESSIONS,
  CONNECTOR_SUBJECT_KINDS,
  CONNECTOR_TOOL_FILES,
  connectorToolName,
  isConnectorSubjectKind,
  isTerminalActionState,
  sameSubject,
  subjectId,
  TERMINAL_ACTION_STATES,
  workspaceSubject,
} from "./shared/connectors"
export type * from "./shared/environment"
export {
  BOT_ENVIRONMENT_SPEC_KEYS,
  DEFAULT_BOT_ENVIRONMENT_SPEC,
} from "./shared/environment"
export type * from "./shared/environment-host"
export {
  EnvironmentHostProblemError,
  INCUS_PROBLEM_CODES,
  PLACEMENT_PROBLEM_CODES,
  PROXMOX_PROBLEM_CODES,
} from "./shared/environment-host"
export type * from "./shared/files"
export { BOT_FILE_ERROR_CODES } from "./shared/files"
export type * from "./shared/managed-sessions"
export { DEFAULT_ANSWERER } from "./shared/managed-sessions"
export type * from "./shared/models"
export {
  BOT_MODEL_ROLES,
  BOT_MODELS_ERROR_CODES,
  DEFAULT_BOT_MODELS,
  PROFILE_DEFAULT_MODEL,
} from "./shared/models"
export type * from "./shared/permission"
export { BOT_PERMISSION } from "./shared/permission"
export type * from "./shared/preset"
export { BOT_PRESET_PREFIX, botPresetId, DEFAULT_TEMPLATE_ID } from "./shared/preset"
export type * from "./shared/prompt"
export { BOT_PROMPT_EXCLUSIONS } from "./shared/prompt"
export type * from "./shared/spaces"
export { parsePublicBaseUrl, SPACE_LIMITS } from "./shared/spaces"
export type * from "./shared/tool-execution"
export { BOT_TOOL_EXECUTIONS, DEFAULT_TOOL_EXECUTION } from "./shared/tool-execution"
export type * from "./shared/vm-host-setup"
export {
  HOST_SETUP_FAILURE_CODES,
  PREFLIGHT_CHECK_IDS,
  SETUP_FAILURE_CODES,
} from "./shared/vm-host-setup"
export type * from "./shared/web"
export {
  BOT_WEB_CAPABILITIES,
  BOT_WEB_ERROR_CODES,
  DEFAULT_WEB_BACKEND,
  DEFAULT_WEB_SETTINGS,
} from "./shared/web"
export type * from "./shared/workspace-connectors"

export const name = "bot-core"

export const inject = [
  "typert",
  "storageDomain",
  "workspaceRegistry",
  "sessionController",
  "sessionData",
  "agentPresets",
  "tools",
  "agents",
  "agentDefaultModel",
  "llm",
  "workingDirectory",
  "approval",
  "sandboxPolicy",
  "connection",
  "typertGateway",
  "remoteAccess",
  "fileUploads",
]

declare module "@deepseek-ai/dsh-llm/types" {
  interface MessageSourceMap {
    bot: { kind: "bot"; form: "notice"; summary: string; detail?: MainNoticeDetail }
    "bot-connector": {
      kind: "bot-connector"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
    }
    "bot-schedule": {
      kind: "bot-schedule"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
    }
    "bot-skills": { kind: "bot-skills"; form: "notice"; summary: string; detail?: MainNoticeDetail }
    "bot-notes": { kind: "bot-notes"; form: "notice"; summary: string; detail?: MainNoticeDetail }
    "bot-connector-event": {
      kind: "bot-connector-event"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
    }
    "bot-main": { kind: "bot-main"; form: "notice"; summary: string; detail?: MainNoticeDetail }
    "bot-file": { kind: "bot-file"; form: "notice"; summary: string; detail?: MainNoticeDetail }
    "bot-session": {
      kind: "bot-session"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
    }
    "bot-heartbeat": {
      kind: "bot-heartbeat"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
    }
    "bot-space": { kind: "bot-space"; form: "notice"; summary: string; detail?: MainNoticeDetail }
    "bot-peer": {
      kind: "bot-peer"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
      peerMessages: readonly string[]
    }
    "bot-peer-status": {
      kind: "bot-peer-status"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
    }
    "bot-peer-session": {
      kind: "bot-peer-session"
      form: "notice"
      summary: string
      detail?: MainNoticeDetail
      peerMessages: readonly string[]
    }
    "working-directory": { kind: "working-directory" }
  }
}

export const DEFAULT_GREETING =
  "You are {name}. This is the very first moment of your Main session, the conversation your owner keeps with you. Greet your owner warmly and briefly in {language}, introduce yourself as {name}, and ask what they would like to do together."

export const DEFAULT_ENVIRONMENT = "incus-vm"

const WORKSPACE_FILES_TIMEOUT_MS = 60_000
const MAX_TIMER_MS = 2147483647
const MAX_DELEGATION_DEPTH = 32
const MAX_SSH_PAYLOAD_BYTES = 32 * 1024 * 1024
const MAX_CHANNEL_FILE_BYTES = 512 * 1024 * 1024
const MAX_SESSION_FETCH_BYTES = 4 * 1024 * 1024 * 1024
const SESSION_FETCH_CHUNK_BYTES = 4 * 1024 * 1024
const SESSION_FETCH_STALL_MS = 60_000
const PRESENTED_READ_MS = 60_000

const OPERATOR_READ_MS = 60_000

async function* singleChunk(data: Uint8Array): AsyncIterable<Uint8Array> {
  yield data
}
const MAIN_INPUT_CHUNK_BYTES = 512 * 1024
const MAIN_INPUT_STAGING_TTL_MS = 60 * 60_000
const CHANNEL_QUERY_MS = 15_000
const RELEASES_READ_LIMIT_MS = 20_000
const RELEASES_RETRY = { firstMs: 60_000, maxMs: 60 * 60_000 } as const

export const DEFAULT_CHANNEL_LIMITS = {
  attachments: { maxCount: 10, maxFileBytes: 25 * 1024 * 1024, maxMessageBytes: 50 * 1024 * 1024 },
  files: { maxBytes: 25 * 1024 * 1024 },
} as const

export const DEFAULT_SESSION_LIMITS = {
  fetch: { maxBytes: 1024 * 1024 * 1024 },
} as const

export const Config = z.object({
  greeting: z
    .string()
    .default(DEFAULT_GREETING)
    .description(
      "Prompt the system sends to a new Main session so the bot speaks first. {name} is the bot's name, {language} the English name of its language (General settings); an empty value uses the default.",
    ),
  allowedPlugins: z
    .array(z.string())
    .default([])
    .description(
      "Plugin packages an overlay from outside (configurePreset) may add, besides those registered templates use. Package names only; paths, URLs and include rows are always refused.",
    ),
  allowedHostTools: z
    .array(z.string())
    .default([])
    .description(
      "Host (global) tools a bot template may grant its bots through hostTools. They run on the Host, outside the bot's environment; a template naming any other is refused.",
    ),
  environment: z
    .string()
    .default(DEFAULT_ENVIRONMENT)
    .description(
      "Id of the only bot environment (registered by another plugin) bot-core accepts; bots run only inside it.",
    ),
  files: z
    .object({
      maxBytes: z
        .natural()
        .min(1)
        .max(MAX_SSH_PAYLOAD_BYTES)
        .default(DEFAULT_FILES_LIMITS.maxBytes)
        .description(
          "Byte cap on one text page and on one byte window of a bot's file; larger ones are refused.",
        ),
      maxFileBytes: z
        .natural()
        .min(1)
        .max(MAX_SSH_PAYLOAD_BYTES)
        .default(DEFAULT_FILES_LIMITS.maxFileBytes)
        .description(
          "Byte cap on reading a bot's complete file (sent base64 over SSH and JSON); larger files are refused.",
        ),
      maxLines: z
        .natural()
        .min(1)
        .default(DEFAULT_FILES_LIMITS.maxLines)
        .description("Default and largest page of a bot's text file, in lines."),
      maxEntries: z
        .natural()
        .min(1)
        .default(DEFAULT_FILES_LIMITS.maxEntries)
        .description("Cap on the entries one directory listing of a bot's workspace returns."),
      maxConcurrent: z
        .natural()
        .min(1)
        .default(DEFAULT_FILES_LIMITS.maxConcurrent)
        .description("Calls of the botFiles Remote served at once per bot; more wait their turn."),
      confineReads: z
        .boolean()
        .default(DEFAULT_FILES_LIMITS.confineReads)
        .description(
          "Refuse reading a bot's files outside its workspace (listing and search always stay inside).",
        ),
      search: z
        .object({
          maxResults: z.natural().min(1).default(DEFAULT_FILES_LIMITS.search.maxResults),
          maxEntries: z.natural().min(1).default(DEFAULT_FILES_LIMITS.search.maxEntries),
          graceMs: z
            .natural()
            .min(1)
            .max(MAX_TIMER_MS)
            .default(DEFAULT_FILES_LIMITS.search.graceMs),
          timeoutMs: z
            .natural()
            .min(1)
            .max(MAX_TIMER_MS)
            .default(DEFAULT_FILES_LIMITS.search.timeoutMs),
          stderrMaxBytes: z.natural().min(1).default(DEFAULT_FILES_LIMITS.search.stderrMaxBytes),
          ripgrep: z
            .string()
            .default(DEFAULT_FILES_LIMITS.search.ripgrep)
            .description(
              "ripgrep inside the bot's environment: an absolute path, or a command its PATH resolves.",
            ),
        })
        .description(
          "Budgets of one search of a bot's workspace (ripgrep in the bot's environment).",
        ),
    })
    .description(
      "Caps of the botFiles Remote, which reads a bot session's files in the bot's environment.",
    ),
  sessions: z
    .object({
      fetch: z
        .object({
          maxBytes: z
            .natural()
            .min(1)
            .max(MAX_SESSION_FETCH_BYTES)
            .default(DEFAULT_SESSION_LIMITS.fetch.maxBytes)
            .description(
              "Largest file session_fetch saves in a bot's inbox; larger ones are refused.",
            ),
        })
        .description("What a bot's Main session may fetch from a session it manages."),
    })
    .description("Limits of the sessions a bot's Main session manages."),
  channels: z
    .object({
      attachments: z
        .object({
          maxCount: z
            .natural()
            .min(1)
            .default(DEFAULT_CHANNEL_LIMITS.attachments.maxCount)
            .description(
              "Most attachments one channel message may bring (the channel may allow fewer).",
            ),
          maxFileBytes: z
            .natural()
            .min(1)
            .max(MAX_CHANNEL_FILE_BYTES)
            .default(DEFAULT_CHANNEL_LIMITS.attachments.maxFileBytes)
            .description(
              "Largest attachment saved in a bot's inbox (<workspace>/.inbox); images follow DSH's own image limits.",
            ),
          maxMessageBytes: z
            .natural()
            .min(1)
            .max(MAX_CHANNEL_FILE_BYTES)
            .default(DEFAULT_CHANNEL_LIMITS.attachments.maxMessageBytes)
            .description("Largest total of one message's attachments."),
        })
        .description(
          "What a person may attach to a message in a channel; more is refused, with the reason.",
        ),
      files: z
        .object({
          maxBytes: z
            .natural()
            .min(1)
            .max(MAX_SSH_PAYLOAD_BYTES)
            .default(DEFAULT_CHANNEL_LIMITS.files.maxBytes)
            .description(
              "Largest file a bot's Main session can present to its channels (each channel also has its own limit).",
            ),
        })
        .description("Files bots send to their channels."),
    })
    .description("Limits of what bots and people exchange through channels."),
})

const EVENT_BATCH_MS = 60_000
const EVENTS_PER_STREAM = 500
const EVENT_RETENTION_MS = 7 * 24 * 60 * 60_000
const UNREAD_EVENT_RETENTION_MS = 30 * 24 * 60 * 60_000
const EVENT_PRUNE_EVERY_MS = 60 * 60_000
const PEER_MESSAGES_KEPT = 500
const SENDER_HELD_EVENTS = 50
const SENDER_CLOSED_RETENTION_MS = 7 * 24 * 60 * 60_000
const SENDER_SWEEP_EVERY_MS = 60 * 60_000

const CONNECTOR_RETENTION_MS = 7 * 24 * 60 * 60_000
const NOTICE_READY_WAIT_MS = 15_000
const NOTICE_RETRY = { initialMs: 5_000, maxMs: 10 * 60_000 } as const
const SCHEDULE_RUNS_KEPT = 20
const UNDELIVERED_KEPT = 200
const MAIN_ORIGINS_KEPT = 1000
const SEPARATE_RUN_LIMIT_MS = 60 * 60_000
export const MAIN_MAINTENANCE_LIMIT_MS = 5 * 60_000
const MAIN_MAINTENANCE_RETRY = { initialMs: 5 * 60_000, maxMs: 2 * 60 * 60_000 } as const

export type BotCoreConfig = ReturnType<typeof Config>

interface BotsDomain {
  table(name: "bots"): BotTable
  table(name: "sessions"): BotTable<BotSessionRecord>
  close(): Promise<void>
}

interface ConnectorsDomain {
  table(name: "actions"): BotTable<ConnectorAction>
  table(name: "permissions"): BotTable<PermissionRecord>
  table(name: "settings"): BotTable<SettingsRecord>
  table(name: "workspace_settings"): BotTable<WorkspaceSettingsRecord>
  table(name: "workspace_permissions"): BotTable<WorkspacePermissionRecord>
  close(): Promise<void>
}

interface NoticesDomain {
  table(name: "notices"): BotTable<NoticeRecord>
  close(): Promise<void>
}

interface ModelsDomain {
  table(name: "models"): BotTable<BotModelsRecord>
  close(): Promise<void>
}

interface WebDomain {
  table(name: "settings"): BotTable<BotWebSettings>
  close(): Promise<void>
}

interface SettingsDomain {
  table(name: "changes"): BotTable<BotSettingChangeRecord>
  close(): Promise<void>
}

interface FeedbackDomain {
  table(name: "reports"): BotTable<FeedbackReportRecord>
  table(name: "settings"): BotTable<FeedbackSettingsRecord>
  table(name: "feature"): BotTable<FeedbackFeatureRecord>
  table(name: "workspaces"): BotTable<FeedbackWorkspaceRecord>
  close(): Promise<void>
}

interface HeartbeatsDomain {
  table(name: "settings"): BotTable<HeartbeatSettingsRecord>
  close(): Promise<void>
}

interface OnboardingDomain {
  table(name: "state"): BotTable<OnboardingRecord>
  close(): Promise<void>
}

interface SchedulesDomain {
  table(name: "jobs"): BotTable<JobRecord>
  table(name: "runs"): BotTable<RunRecord>
  close(): Promise<void>
}

interface VaultsDomain {
  table(name: "accounts"): BotTable<VaultAccountRecord>
  table(name: "grants"): BotTable<VaultGrantRecord>
  table(name: "uses"): BotTable<VaultUseRecord>
  table(name: "fingerprints"): BotTable<VaultFingerprintRecord>
  table(name: "incidents"): BotTable<VaultIncidentRecord>
  close(): Promise<void>
}

const GUARD_SCRYPT = { N: 2 ** 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const
const GUARD_DIGEST_BYTES = 32

const guardDigest = (bytes: Uint8Array, salt: Uint8Array): Promise<string> =>
  new Promise((resolve, reject) => {
    scrypt(bytes, salt, GUARD_DIGEST_BYTES, GUARD_SCRYPT, (error, key) => {
      if (error !== null) reject(error)
      else resolve(key.toString("base64"))
    })
  })

const GUARD_SCAN_LIMIT = 2 * 1024 * 1024

const guardKeyCache = new WeakMap<GuardKeyMaterial, GuardKeys>()

function derivedGuardKeys(material: GuardKeyMaterial): GuardKeys {
  const known = guardKeyCache.get(material)
  if (known !== undefined) return known
  const keys = guardKeysOf(material)
  guardKeyCache.set(material, keys)
  return keys
}

function guardKeysOf(material: GuardKeyMaterial): GuardKeys {
  const key = Buffer.from(material.key, "base64")
  const salt = Buffer.from(material.salt, "base64")
  const derive = (info: string, length: number) =>
    new Uint8Array(hkdfSync("sha256", key, salt, `dsh-bot-core vault-guard ${info}`, length))
  return {
    id: Buffer.from(derive("key id", 8)).toString("hex"),
    hash: rollingHashFrom(derive("rolling hash", ROLLING_HASH_BYTES)),
    salt,
  }
}

interface ConnectionsDomain {
  table(name: "connections"): BotTable<StoredConnectionRecord>
  table(name: "grants"): BotTable<GrantRecord>
  table(name: "clients"): BotTable<ClientRecord>
  table(name: "removals"): BotTable<RemovalRecord>
  table(name: "workspace_grants"): BotTable<WorkspaceConnectionGrantRecord>
  close(): Promise<void>
}

interface SendersDomain {
  table(name: "policies"): BotTable<SenderPolicyRecord>
  table(name: "inquiries"): BotTable<SenderInquiryRecord>
  table(name: "migrations"): BotTable<SenderMigrationRecord>
  close(): Promise<void>
}

interface PeersDomain {
  table(name: "groups"): BotTable<PeerGroupRecord>
  table(name: "members"): BotTable<PeerMemberRecord>
  table(name: "messages"): BotTable<PeerMessageRecord>
  close(): Promise<void>
}

interface EventsDomain {
  table(name: "events"): BotTable<EventRecord>
  table(name: "cursors"): BotTable<CursorRecord>
  close(): Promise<void>
}

interface WebServerServices {
  webServer: {
    registerUpgrade(route: {
      readonly path: string
      readonly handler: (
        request: IncomingMessage,
        socket: Duplex,
        head: Buffer,
      ) => void | Promise<void>
    }): () => void
    register(
      route:
        | {
            readonly kind: "exact"
            readonly path: string
            resource(request: Request): Promise<Response>
          }
        | {
            readonly kind: "prefix"
            readonly path: string
            handler(request: IncomingMessage, response: ServerResponse): Promise<void>
          },
    ): () => void
  }
}

interface SpacesDomain {
  table(name: "spaces"): BotTable<SpaceRecord>
  table(name: "revisions"): BotTable<SpaceRevision>
  table(name: "access"): BotTable<SpaceAccessRecord>
  table(name: "kv"): BotTable<SpaceKvRecord>
  table(name: "settings"): BotTable<SpaceSettingsRecord>
  close(): Promise<void>
}

interface DshHomeServices {
  dshHomePath(...segments: string[]): string
}

interface WebAppServices {
  webApp: { getAdvertisedUrl(): string }
}

interface SkillsDomain {
  table(name: "history"): BotTable<SkillHistoryRecord>
  table(name: "usage"): BotTable<SkillUsageRecord>
  table(name: "settings"): BotTable<SkillSettingsRecord>
  table(name: "marks"): BotTable<SkillMarkRecord>
  table(name: "curation"): BotTable<SkillCurationRecord>
  close(): Promise<void>
}

interface ManagedSessionsDomain {
  table(name: "sessions"): BotTable<ManagedSessionRecord>
  table(name: "workspaces"): BotTable<WorkspaceGrantRecord>
  table(name: "relays"): BotTable<RelayRecord>
  close(): Promise<void>
}

interface MainsDomain {
  table(name: "settings"): BotTable<StoredMainSettings>
  table(name: "overrides"): BotTable<StoredMainOverride>
  table(name: "activity"): BotTable<MainActivityRecord>
  close(): Promise<void>
}

interface TokenMeterServices {
  tokenMeter: {
    contextPressure(session: LiveAgent["session"]): {
      readonly pressureTokens?: number
      readonly contextWindow?: number
    }
  }
}

interface EnvironmentSpecsDomain {
  table(name: "specs"): BotTable<EnvironmentSpecRecord>
  close(): Promise<void>
}

interface SessionQueryServices {
  sessionQuery: {
    observeSession(
      sessionId: string,
      options: { readonly signal: AbortSignal; readonly projectionMode: "none" },
    ): Promise<SessionLog & Disposable>
    observeSession(
      sessionId: string,
      options: { readonly signal: AbortSignal; readonly projectionMode: "all" },
    ): Promise<{ readonly projections?: { readonly values: unknown } } & Disposable>
  }
}

const SESSION_NOT_FOUND = "SESSION_QUERY_SESSION_NOT_FOUND"

interface AttachmentReads {
  readonly attachments: {
    readImage(ref: MainImageRef, signal?: AbortSignal): Promise<{ readonly data: Uint8Array }>
    readFileStream(ref: unknown, signal?: AbortSignal): AsyncIterable<Uint8Array>
  }
}

interface UndeliveredDomain {
  table(name: "records"): BotTable<UndeliveredRecord>
  close(): Promise<void>
}

interface ChannelsDomain {
  table(name: "channels"): BotTable<ChannelRecord>
  table(name: "shared"): BotTable<SharedChannelRecord>
  close(): Promise<void>
}

interface AnswersDomain {
  table(name: "answers"): BotTable<StoredAnswers>
  close(): Promise<void>
}

interface HostServices {
  typert: TypertRegistry
  storageDomain: {
    open(spec: typeof BOTS_DOMAIN): Promise<BotsDomain>
    open(spec: typeof CHANNELS_DOMAIN): Promise<ChannelsDomain>
    open(spec: typeof UNDELIVERED_DOMAIN): Promise<UndeliveredDomain>
    open(spec: typeof CONNECTORS_DOMAIN): Promise<ConnectorsDomain>
    open(spec: typeof NOTICES_DOMAIN): Promise<NoticesDomain>
    open(spec: typeof SCHEDULES_DOMAIN): Promise<SchedulesDomain>
    open(spec: typeof CONNECTIONS_DOMAIN): Promise<ConnectionsDomain>
    open(spec: typeof VAULTS_DOMAIN): Promise<VaultsDomain>
    open(spec: typeof EVENTS_DOMAIN): Promise<EventsDomain>
    open(spec: typeof SENDERS_DOMAIN): Promise<SendersDomain>
    open(spec: typeof PEERS_DOMAIN): Promise<PeersDomain>
    open(spec: typeof WEB_DOMAIN): Promise<WebDomain>
    open(spec: typeof MAINS_DOMAIN): Promise<MainsDomain>
    open(spec: typeof SKILLS_DOMAIN): Promise<SkillsDomain>
    open(spec: typeof MODELS_DOMAIN): Promise<ModelsDomain>
    open(spec: typeof MANAGED_SESSIONS_DOMAIN): Promise<ManagedSessionsDomain>
    open(spec: typeof ENVIRONMENT_SPECS_DOMAIN): Promise<EnvironmentSpecsDomain>
    open(spec: typeof ONBOARDING_DOMAIN): Promise<OnboardingDomain>
    open(spec: typeof SETTINGS_DOMAIN): Promise<SettingsDomain>
    open(spec: typeof HEARTBEATS_DOMAIN): Promise<HeartbeatsDomain>
    open(spec: typeof SPACES_DOMAIN): Promise<SpacesDomain>
    open(spec: typeof FEEDBACK_DOMAIN): Promise<FeedbackDomain>
    open(spec: typeof ANSWERS_DOMAIN): Promise<AnswersDomain>
  }
  workspaceRegistry: {
    readonly archivedSessionIds: readonly string[]
    unarchiveSession(sessionId: string): Promise<void>
    archiveSession(sessionId: string, options?: { stopActivity?: boolean }): Promise<void>
    get(id: string): { sessionIds: readonly string[] } | undefined
    delete(id: string): Promise<boolean>
  } & WorkspaceDirectory
  sessionController: {
    create(
      request: { workspaceId: string; agentPreset: string } | { cwd: string },
    ): Promise<{ sessionId: string; agentPreset?: string }>
    rename(request: { sessionId: string; title: string }): Promise<unknown>
    resolveAgent(sessionId: string): Promise<{ agent: AgentLike } | { error: unknown }>
    prompt(
      request: {
        requestId: string
        sessionId: string
        mode: "queue" | "steer"
        content: readonly PromptPart[]
        clientTimeZone?: string
      },
      signal: AbortSignal,
    ): Promise<{ accepted: true }>
    cancel(request: { sessionId: string }): { accepted: true }
  }
  agentDefaultModel: {
    currentSelection(): BotModelSelection
  }
  llm: LlmRegistry
  workingDirectory: {
    get(session: LiveAgent["session"]): string
  }
  approval: WorkspaceApprovalService & {
    overrideOf(session: LiveAgent["session"]): ApprovalPolicy | undefined
  }
  sandboxPolicy: {
    overrideOf(session: LiveAgent["session"]): SandboxMode | undefined
    resolve(request: { session: LiveAgent["session"] }): SandboxExecutionPolicy
  }
  connection: {
    createPeer(options: {
      readonly principal: BotPrincipal
      readonly interactions: "none"
    }): DshPeer
  }
  typertGateway: { invoke(request: DshInvokeRequest): Promise<unknown> }
  remoteAccess: {
    registerPolicy(kind: BotPrincipal["kind"], policy: DshAccessPolicy): () => void
    invalidate(): void
  }
  fileUploads: DshFileUploads
}

interface PermissionPresetServices {
  permissionPresets: PermissionPresets<LiveAgent["session"]>
}

interface AgentLike {
  followup(message: ReturnType<typeof createUserMessage>): void
}

interface LiveAgent {
  readonly id: string
  readonly ctx: Context
  readonly status: "idle" | "running"
  readonly model: {
    current(): BotModelSelection | undefined
    select(selection: BotModelSelection): void
  }
  readonly inbox: {
    readonly nextTurn: readonly UserMessage[]
    readonly nextStep: readonly UserMessage[]
    remove(messageId: string): boolean
  }
  readonly session: {
    readonly id: string
    readonly header: {
      readonly cwd?: string
      readonly parentSession?: string
      readonly agentPreset?: string
      readonly origin?: string
      readonly isSeeded?: boolean
    }
    append(type: "workspace-root/change", data: { cwd: string }): unknown
    deriveMessages(): readonly TranscriptMessage[]
    ownEvents(): readonly LoggedEvent[]
    snapshotEvents(): readonly ReviewSeedEvent[]
    requestHeader():
      | { readonly config: { provider: string; model: string; reasoningEffort?: string } }
      | undefined
  }
  inject(message: UserMessage): void
  followup(message: UserMessage): void
  steer(message: UserMessage): void
}

function asUserMessage(message: NoticeMessage): UserMessage {
  return message as unknown as UserMessage
}

function noticeAgentOf(agent: LiveAgent): NoticeAgent {
  return {
    get status() {
      return agent.status
    },
    queued: (messageId) =>
      [...agent.inbox.nextTurn, ...agent.inbox.nextStep].some(
        (message) => message.id === messageId,
      ),
    unqueue(messageId) {
      agent.inbox.remove(messageId)
    },
    recorded: (messageId) =>
      agent.session.deriveMessages().some((message) => message.id === messageId),
    followup: (message) => agent.followup(asUserMessage(message)),
    inject: (message) => agent.inject(asUserMessage(message)),
  }
}

interface ToolsService {
  getAll(scope?: object): readonly ToolEntry[]
}

interface PresetServices {
  agentPresets: {
    register(preset: ComposedPreset): Promise<() => Promise<void>>
    resolve(id: string): Promise<{ id: string; broken?: string }>
    composedPreset(ctx: Context): string | undefined
    select(agent: LiveAgent, agentPreset: string): Promise<string>
    list(): Promise<readonly { id: string; name?: string; broken?: string }[]>
    readonly defaultId: string
    mount(ctx: Context, id: string): Promise<{ id: string }>
    serviceFor(agent: { ctx: Context }, name: "fs"): EnvironmentFs | undefined
  }
  tools: ToolsService
  agents: {
    list(): LiveAgent[]
    get(id: string): LiveAgent | undefined
    currentInitiator(): LiveAgent | undefined
    withoutInitiator<T>(operation: () => T): T
    create(options: {
      sessionId: string
      agentOptions: object
      meta: {
        cwd: string
        agentPreset: string
        parentSession?: string
        origin?: "subagent"
      }
      setup: LiveAgentSetup
    }): Promise<LiveAgentHandle>
  } & SeededAgentServices<LiveAgentSetup, LiveAgentHandle>["agents"]
  sessionData: SeededAgentServices<LiveAgentSetup, LiveAgentHandle>["sessionData"]
}

type LiveAgentSetup = (agentCtx: Context, agent: LiveAgent) => Promise<void>

interface LiveAgentHandle {
  readonly agent: LiveAgent
  dispose(): Promise<void>
}

interface CredentialServices {
  credentials: CredentialRecords
}

interface AttachmentServices {
  attachments: { readonly imageLimits: ImageLimits }
}

interface UserQuestionsServices {
  userQuestions: {
    attachWait(
      agent: LiveAgent,
      callId: string,
      signal: AbortSignal,
    ): AsyncIterable<{ remainingMs: number }>
    answer(agent: LiveAgent, callId: string, answer: DshQuestionAnswer): boolean
  }
  sessionProjections: {
    snapshot(
      session: LiveAgent["session"],
      keys: readonly ["userQuestions"],
    ): { values: { userQuestions?: { active: readonly DshPendingQuestion[] } } }
    onChanged(listener: (session: { id: string }, key: string) => void): () => void
  }
}

interface ScopedTools {
  tools: {
    restrict(filter: { deny: readonly string[] }): () => void
    guard(
      guard: (
        execution: Readonly<Pick<ToolExecution, "name" | "parent" | "definition">>,
      ) => string | undefined,
    ): () => void
  }
}

interface HostEvents {
  on(
    name: string,
    // biome-ignore lint/suspicious/noExplicitAny: -
    listener: (...args: any[]) => unknown,
    options?: { prepend?: boolean },
  ): () => void
}

const RESUME_WAIT_MS = 15_000

const MAIN_MODEL_WAIT_MS = 10_000

const SKILL_REVIEW_LIMIT_MS = 5 * 60_000
const SKILL_CURATION_LIMIT_MS = 10 * 60_000
const SKILL_SWEEP_LIMIT_MS = 2 * 60_000
const SKILL_READ_LIMIT_MS = 60_000
const SETTINGS_READ_MS = 20_000
const NOTES_READ_LIMIT_MS = 60_000
const HEARTBEAT_READ_LIMIT_MS = 30_000

const ENVIRONMENT_WAIT_MS = 3 * 60_000
const ENVIRONMENT_INTERVAL_MS = 3_000
const ENVIRONMENT_PROBE_MS = 75_000

export async function apply(ctx: Context, config: BotCoreConfig): Promise<void> {
  const services = ctx as unknown as HostServices
  const host = ctx as unknown as PresetServices
  const events = ctx as unknown as HostEvents
  const warn = (message: string) => ctx.logger.warn(message)
  const startedAt = Date.now()

  const storage = createStorageLifetime()
  ctx.effect(() => () => storage.close(), "bot-core: storage")

  const timers = new Set<ReturnType<typeof setTimeout>>()
  let unloading = false
  const unload = new AbortController()
  let stop: () => void = () => {}
  const stopped = new Promise<void>((resolveStop) => {
    stop = resolveStop
  })
  const halt = () => {
    unloading = true
    unload.abort()
    stop()
  }
  ctx.effect(
    () => () => {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      halt()
    },
    "bot-core: timers",
  )
  const later = (work: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      work()
    }, ms)
    timers.add(timer)
    return () => {
      clearTimeout(timer)
      timers.delete(timer)
    }
  }
  const sleep = (ms: number) =>
    Promise.race([new Promise<void>((done) => void later(done, ms)), stopped])

  const newBotId = () => randomUUID().slice(0, 8)

  const catalog = createTemplateCatalog({ warn })
  ctx.effect(() => catalog.register(defaultTemplate()), "bot-core: default template")

  const domain = await storage.open(() => services.storageDomain.open(BOTS_DOMAIN))
  const table = domain.table("bots")

  const botIds = () => [...table.entries()].map(([id]) => id)
  await migrateToolExecutions(table)
  const workspacePlaces = (): WorkspacePlace[] => workspacePlacesOf(services.workspaceRegistry)
  const workspaceExists = (workspaceId: string) =>
    services.workspaceRegistry.list().some((workspace) => workspace.id === workspaceId)
  const subjectExists = (subject: ConnectorSubject) =>
    subject.kind === "bot"
      ? table.get(subject.botId) !== undefined
      : workspaceExists(subject.workspaceId)

  const modelsDomain = await storage.open(() => services.storageDomain.open(MODELS_DOMAIN))
  const modelStore = createBotModelStore({
    models: modelsDomain.table("models"),
    queue: storage.queue(),
    now: Date.now,
  })
  const profileDefault = (): BotModelSelection => services.agentDefaultModel.currentSelection()
  const modelCatalog = createModelCatalog({ llm: services.llm, profileDefault })
  const botModels = createBotModels({
    store: modelStore,
    catalog: modelCatalog,
    profileDefault,
    exists: (botId) => table.get(botId) !== undefined,
  })
  await modelStore.migrate(botIds())

  const webDomain = await storage.open(() => services.storageDomain.open(WEB_DOMAIN))
  const webSettingsStoredBefore = webDomain.table("settings").get(WEB_SETTINGS_KEY) !== undefined
  const webStore = await openWebSettingsStore({
    webSettings: webDomain.table("settings"),
    queue: storage.queue(),
  })
  const webBackends = createWebBackendCatalog()
  const webState = createWebState({ store: webStore, catalog: webBackends, warn })
  ctx.effect(() => () => webState.dispose(), "bot-core: web lookup state")
  const webComposition = (): WebComposition => webState.servable()

  const connectorsDomain = await storage.open(() => services.storageDomain.open(CONNECTORS_DOMAIN))
  const connectorCatalog = createConnectorCatalog()
  const connectorPermissions = createConnectorPermissions({
    queue: storage.queue(),
    records: connectorsDomain.table("permissions"),
    workspacePermissions: connectorsDomain.table("workspace_permissions"),
    catalog: connectorCatalog,
    now: Date.now,
  })
  const specsDomain = await storage.open(() =>
    services.storageDomain.open(ENVIRONMENT_SPECS_DOMAIN),
  )
  const botSettingsQueue = storage.queue()
  const specStore = createEnvironmentSpecStore({
    records: specsDomain.table("specs"),
    queue: botSettingsQueue,
    needs: (botId) => connectorNeeds(botId),
    now: Date.now,
  })
  const connectorSettings = createConnectorSettings({
    records: connectorsDomain.table("settings"),
    workspaceSettings: connectorsDomain.table("workspace_settings"),
    catalog: connectorCatalog,
    queue: botSettingsQueue,
    spec: (botId) => specStore.get(botId),
    now: Date.now,
  })
  await connectorSettings.migrateDeliveries()
  const connectorNeeds = (botId: string) =>
    environmentNeeds(connectorCatalog.list(), (connectorId) =>
      connectorSettings.enabled(botSubject(botId), connectorId),
    )
  const connectionsDomain = await storage.open(() =>
    services.storageDomain.open(CONNECTIONS_DOMAIN),
  )
  const connectionStore = await openConnectionStore({
    queue: storage.queue(),
    connections: connectionsDomain.table("connections"),
    grants: connectionsDomain.table("grants"),
    workspaceConnectionGrants: connectionsDomain.table("workspace_grants"),
    clients: connectionsDomain.table("clients"),
    pendingRemovals: connectionsDomain.table("removals"),
    now: Date.now,
  })
  const onboardingDomain = await storage.open(() => services.storageDomain.open(ONBOARDING_DOMAIN))
  const releases = releaseSourceOf(manifest)
  const onboardingStore = await openOnboardingStore({
    queue: storage.queue(),
    onboardingState: onboardingDomain.table("state"),
    prior: () => ({
      bots: botIds().length > 0,
      webSettings: webSettingsStoredBefore,
      oauthClients: [...connectionsDomain.table("clients").entries()].length > 0,
    }),
    version: releases.version,
    now: Date.now,
  })
  const releaseNotes = createReleaseNotesKeeper({
    version: releases.version,
    seen: () => onboardingStore.current().notesSeen,
    subscribe: (listener) => onboardingStore.subscribe(listener),
    fetch: (seen, signal) =>
      fetchDueNotes(
        { fetch: (url, init) => fetch(url, init), repository: releases.repository },
        seen,
        releases.version,
        AbortSignal.any([signal, AbortSignal.timeout(RELEASES_READ_LIMIT_MS)]),
      ),
    record: async (version) => {
      await onboardingStore.change((current) =>
        acknowledging(current, version, releases.version, Date.now()),
      )
    },
    later,
    retry: RELEASES_RETRY,
    warn,
  })
  ctx.effect(() => () => releaseNotes.dispose(), "bot-core: release notes")
  const connectionProviders = createConnectionProviders()
  const connectionServices = createConnectionServices(connectorCatalog, connectionProviders)
  const connectorAccounts = createConnectorAccounts({
    store: connectionStore,
    providers: connectionProviders,
  })
  let credentialRecords: ConnectionCredentialRecords | undefined
  const credentials = (): ConnectionCredentialRecords => {
    if (credentialRecords === undefined) {
      throw new Error("DSH's credential store is not available, so no connection can be used")
    }
    return credentialRecords
  }
  const connectionVault = createConnectionVault({
    readRecord: (key) => credentials().readRecord(key),
    modifyRecord: (key, mutate) => credentials().modifyRecord(key, mutate),
    deleteRecord: (key) => credentials().deleteRecord(key),
  })
  const credentialRecordStore = createCredentialRecords({
    readRecord: (key) => credentials().readRecord(key),
    modifyRecord: (key, mutate) => credentials().modifyRecord(key, mutate),
    deleteRecord: (key) => credentials().deleteRecord(key),
  })
  const secretRecordStore = createSecretValueRecords({
    readRecord: (key) => credentials().readRecord(key),
    modifyRecord: (key, mutate) => credentials().modifyRecord(key, mutate),
    deleteRecord: (key) => credentials().deleteRecord(key),
  })
  const credentialFetch: CredentialFetch = (url, init) => fetch(url, init)
  const oauthClients = createOAuthClients({
    store: connectionStore,
    vault: connectionVault,
    providers: connectionProviders,
    warn,
  })
  const oauthFetch: OAuthFetch = (url, init) => fetch(url, init)
  const connectionTokens = createConnectionTokens({
    store: connectionStore,
    vault: connectionVault,
    providers: connectionProviders,
    client: (provider) => oauthClients.credentials(provider),
    fetch: oauthFetch,
    now: Date.now,
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  const connectionOf = createConnectionAccess({
    providers: connectionProviders,
    store: connectionStore,
    tokens: connectionTokens,
    credentials: credentialRecordStore,
    secrets: secretRecordStore,
    fetch: credentialFetch,
    deadline: (ms) => AbortSignal.timeout(ms),
    warn,
  })
  const connectionOpen = createConnectionOpener({
    store: connectionStore,
    open: connectionOf,
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  const mcpServers = createMcpServersProvider(warn)
  new BotMcpServersRemoteService(ctx, { provider: mcpServers })
  const managedStatus = createManagedStatus({
    providers: connectionProviders,
    store: connectionStore,
    warn,
  })
  ctx.effect(() => managedStatus.start(), "bot-core: managed connection status")
  const connectionRemovals = createConnectionRemovals({
    providers: connectionProviders,
    store: connectionStore,
    readiness: managedStatus,
    deadline: (ms) => AbortSignal.timeout(ms),
    now: Date.now,
    warn,
  })
  ctx.effect(() => connectionRemovals.start(), "bot-core: pending account removals")
  const loadOAuthClients = () => {
    if (credentialRecords === undefined) return
    for (const provider of connectionProviders.list()) {
      if (provider.kind === "oauth") void oauthClients.load(provider.id)
    }
  }
  const accountName = (connectionId: string) => {
    const record = connectionStore.get(connectionId)
    return record === undefined ? connectionId : connectionName(record)
  }
  const sendersDomain = await storage.open(() => services.storageDomain.open(SENDERS_DOMAIN))
  const senderStore = createSenderStore({
    queue: storage.queue(),
    senderPolicies: sendersDomain.table("policies"),
    senderInquiries: sendersDomain.table("inquiries"),
    senderMigrations: sendersDomain.table("migrations"),
    now: Date.now,
  })
  await senderStore.migrate(connectionStore.list().map((record) => record.id))
  await senderStore.purge((connectionId) => connectionStore.get(connectionId) !== undefined)
  const senderPolicies = createSenderPolicies({
    lock: storage.lock(),
    store: senderStore,
    release: (release) => eventPoller.release(release),
    account: accountName,
    connectorName: (connectorId) => connectorCatalog.get(connectorId)?.name,
    newId: () => `snd-${randomBytes(6).toString("hex")}`,
    now: Date.now,
    maxHeld: SENDER_HELD_EVENTS,
    closedRetentionMs: SENDER_CLOSED_RETENTION_MS,
  })
  ctx.inject(["credentials"], (credentialsCtx) => {
    const records = (credentialsCtx as unknown as { credentials: ConnectionCredentialRecords })
      .credentials
    credentialsCtx.effect(() => {
      credentialRecords = records
      loadOAuthClients()
      return () => {
        credentialRecords = undefined
      }
    }, "bot-core: connection credentials")
  })

  const environments = createEnvironmentKeeper({
    target(botId) {
      const record = table.get(botId)
      return record === undefined
        ? undefined
        : { id: botId, name: record.name, toolExecution: toolExecutionOf(botId, record) }
    },
    spec: (botId) => specStore.get(botId),
    adopt: async (botId, inspected) =>
      specStore.adopt(
        botId,
        inspected === undefined
          ? { origin: "default", spec: await initialSpecs.spec(botId, connectorNeeds(botId)) }
          : { origin: "inspected", spec: inspected },
      ),
    botIds,
    held: (botId) => table.get(botId)?.creationFailure !== undefined,
    release: (botId) => realizer.refresh(botId),
    later,
    now: Date.now,
    warn,
    acceptedId: config.environment,
  })
  const initialSpecs = createInitialSpecs({ environment: environments })

  const filesSecret = randomBytes(32)
  const realizer = createPresetRealizer({
    catalog,
    source: (botId) => table.get(botId),
    botIds,
    allowedHostTools: new Set(config.allowedHostTools),
    web: webComposition,
    environment: environments,
    seal: (revision) => createHmac("sha256", filesSecret).update(revision).digest("hex"),
    register: (preset) => host.agentPresets.register(preset),
    diagnose: async (presetId) => (await host.agentPresets.resolve(presetId)).broken,
    later,
    warn,
  })
  ctx.effect(() => () => realizer.dispose(), "bot-core: bot presets")
  const registered = realizer.refreshAll()
  ctx.effect(() => {
    let offered = JSON.stringify(webComposition())
    return webState.subscribe(() => {
      const next = JSON.stringify(webComposition())
      if (next === offered) return
      offered = next
      void realizer.refreshAll()
    })
  }, "bot-core: web lookup of bot presets")
  const revisionTokens = new Map<string, Set<string>>()
  ctx.effect(
    () =>
      realizer.subscribe((botId) => {
        const token = realizer.registration(botId)?.revisionToken
        if (token === undefined) return
        const tokens = revisionTokens.get(botId) ?? new Set<string>()
        tokens.add(token)
        revisionTokens.set(botId, tokens)
      }),
    "bot-core: revisions registered during this load",
  )
  const webBridge = createWebBridge({
    state: webState,
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    caller: () => host.agents.currentInitiator()?.id,
  })
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    const boundary = turnBoundaryOf(event)
    if (boundary?.edge === "start") webBridge.turnStarted(session.id)
    if (boundary?.edge === "end") webBridge.turnEnded(session.id)
  })
  const webVaultLock = storage.lock()
  ctx.inject(["credentials"], (webCtx) => {
    const credentials = (webCtx as unknown as CredentialServices).credentials
    webCtx.effect(
      () => webState.attachVault(createWebSecretVault(credentials, webVaultLock)),
      "bot-core: web lookup secrets",
    )
  })
  void environments.sync()
  ctx.effect(
    () => environments.subscribe((botId) => void realizer.refresh(botId, { retry: true })),
    "bot-core: bot environment changes",
  )

  const greeting = config.greeting.trim().length > 0 ? config.greeting : DEFAULT_GREETING

  const renameMain = async (sessionId: string, title: string) => {
    await services.sessionController.rename({ sessionId, title })
  }

  const profileDefaultOptions = () => ({
    get provider() {
      return profileDefault().provider
    },
    get model() {
      return profileDefault().model
    },
    get reasoningEffort() {
      return profileDefault().reasoningEffort
    },
  })

  const creating = new Set<string>()
  const mainForks = createMainForks()
  const createAgent = async (request: {
    cwd: string
    agentPreset: string
    model: SessionModel
  }) => {
    const { model } = request
    let mounted: string | undefined
    const sessionId = `session-${randomUUID()}`
    creating.add(sessionId)
    const { agent } = await host.agents
      .create({
        sessionId,
        agentOptions: model.kind === "fixed" ? { ...model.selection } : profileDefaultOptions(),
        meta: { cwd: request.cwd, agentPreset: request.agentPreset },
        async setup(agentCtx, created) {
          installModelSelection(agentCtx)
          if (model.kind === "fixed") created.model.select(model.selection)
          mounted = (await host.agentPresets.mount(agentCtx, request.agentPreset)).id
        },
      })
      .finally(() => creating.delete(sessionId))
    return { sessionId: agent.id, agentPreset: mounted ?? request.agentPreset }
  }

  let startMain: (bot: { id: string; name: string }) => Promise<string> = () =>
    Promise.reject(new Error("bot-core is starting"))
  let openMain: (bot: BotView) => void = () => {
    throw new Error("bot-core is starting")
  }

  const creationConnectors = createCreationConnectors({
    catalog: connectorCatalog,
    settings: connectorSettings,
  })
  const registry = createBotRegistry({
    queue: storage.queue(),
    lock: storage.lock(),
    table,
    sessions: domain.table("sessions"),
    admit() {
      if (environments.current() === undefined) {
        throw new Error("no bot environment is registered, so no bot can run; nothing was created")
      }
    },
    connectors: creationConnectors,
    specs: {
      initial: (id, connectors) =>
        initialSpecs.spec(
          id,
          environmentNeeds(connectors, () => true),
        ),
      create: (id, spec) => specStore.create(id, spec),
      discard: (id) => specStore.discard(id),
    },
    models: {
      initial: (change) => botModels.initial(change),
      store: (id, models) => modelStore.create(id, models),
      discard: (id) => modelStore.discard(id),
    },
    startMain: (bot) => startMain(bot),
    openMain: (bot) => openMain(bot),
    renameMain,
    canonicalTimezone(value) {
      if (typeof value !== "string") throw new Error("timezone must be a string")
      return canonicalTimezone(value)
    },
    warn,
    newId: newBotId,
    now: Date.now,
  })

  const preparations = createSessionPreparations()
  const initialChannels = createInitialChannelsGate(warn)
  const lifecycle = createBotLifecycle({
    registry,
    environment: environments,
    preparations,
    channels: initialChannels,
    preset: {
      settle: (botId) => realizer.refresh(botId),
      registered: (botId) => realizer.registration(botId) !== undefined,
    },
    cleanup: (bot) =>
      cleanupBotSessions(
        {
          archive: (id) => services.workspaceRegistry.archiveSession(id, { stopActivity: true }),
          deleteWorkspace: (id) => services.workspaceRegistry.delete(id),
        },
        bot,
      ),
    now: Date.now,
    warn,
  })

  await registry.migrateTimezones(() => new Intl.DateTimeFormat().resolvedOptions().timeZone)
  await registry.migrateBusyDelivery()
  await registry.migrateAvatars()

  registry
    .migrateLegacy(
      (workspaceId) => services.workspaceRegistry.get(workspaceId)?.sessionIds,
      (workspaceId) => services.workspaceRegistry.delete(workspaceId),
    )
    .catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(`bot-core: could not migrate the bots' legacy Workspaces: ${String(error)}`)
    })

  const sessions = createBotSessions({
    realizer,
    exists: (botId) => table.get(botId) !== undefined,
    workspace: () => environments.current()?.workspace,
    model: (botId, request) => botModels.sessionModel(botId, request),
    create: createAgent,
    adopt: (botId, sessionId, membership) => registry.adopt(botId, sessionId, membership),
    prepare: (sessionId) => prepareSession(sessionId, () => waitForSessionEnvironment(sessionId)),
    rename: renameMain,
    warn,
  })

  const mainModels = createMainModelApplier({
    store: modelStore,
    mainOf: (botId) => table.get(botId)?.mainSessionId,
    agent: (sessionId) => host.agents.get(sessionId),
    resolve: (choice) => botModels.resolve(choice),
    warn,
  })
  const applyMainModel = (botId: string) => {
    mainModels.apply(botId).catch((error: unknown) => {
      warn(`bot-core: could not apply the main model of bot "${botId}": ${String(error)}`)
    })
  }
  ctx.effect(() => modelStore.subscribe(applyMainModel), "bot-core: main model of Main sessions")

  const waitForSessionEnvironment = (sessionId: string) => {
    const agent = host.agents.get(sessionId)
    const fs = agent === undefined ? undefined : host.agentPresets.serviceFor(agent, "fs")
    const workspace = environments.current()?.workspace ?? agent?.session.header.cwd
    return waitForEnvironment(
      {
        probe:
          fs === undefined || workspace === undefined
            ? undefined
            : async (signal: AbortSignal) => {
                const target = (await fs.resolve(workspace, { signal })) as never
                const info = await fs.stat(target, signal)
                if (info?.type !== "directory") throw new Error(`${workspace} is not a directory`)
              },
        sleep,
        now: Date.now,
        stopped: () => unloading,
        warn,
        budgetMs: ENVIRONMENT_WAIT_MS,
        intervalMs: ENVIRONMENT_INTERVAL_MS,
        probeTimeoutMs: ENVIRONMENT_PROBE_MS,
      },
      `session "${sessionId}"`,
    )
  }

  const prepareSession = (sessionId: string, work: () => Promise<unknown>) => {
    preparations.run(sessionId, work).catch((error: unknown) => {
      warn(`bot-core: could not prepare session "${sessionId}": ${String(error)}`)
    })
  }

  const createMainSession = async (bot: { id: string; name: string }) => {
    const { main } = modelStore.get(bot.id).models
    const { sessionId } = await sessions.create(bot.id, { title: bot.name })
    await modelStore.markApplied(bot.id, main)
    return sessionId
  }
  startMain = createMainSession
  openMain = (bot) => {
    applyMainModel(bot.id)
    const sessionId = bot.mainSessionId
    prepareSession(sessionId, async () => {
      if (!(await waitForSessionEnvironment(sessionId))) return
      await placeWorkspaceFiles(bot.id)
      const resolved = await services.sessionController.resolveAgent(sessionId)
      if ("error" in resolved) throw resolved.error
      resolved.agent.followup(
        createUserMessage({
          content: [{ type: "text", text: greetingText(greeting, bot).trim() }],
          source: { kind: "bot", form: "notice", summary: `${bot.name}: Main session started` },
        }),
      )
    })
  }

  const sessionOf = createSessionIdentity<LiveAgent>({
    isBot: (botId) => realizer.isBot(botId),
    recorded: (sessionId) => registry.botOfSession(sessionId),
    agent: (sessionId) => host.agents.get(sessionId),
  })
  const sessionBotOf = (agent: LiveAgent) => botOfIdentity(sessionOf(agent))
  const origins = createMainOrigins({ kept: MAIN_ORIGINS_KEPT })
  const undeliveredDomain = await storage.open(() =>
    services.storageDomain.open(UNDELIVERED_DOMAIN),
  )
  const undelivered = createUndeliveredStore({
    queue: storage.queue(),
    undeliveredRecords: undeliveredDomain.table("records"),
    kept: UNDELIVERED_KEPT,
  })
  const forgetUndelivered = () =>
    undelivered
      .purge((botId) => table.get(botId) !== undefined)
      .catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(`bot-core: could not forget the undelivered replies of deleted bots: ${String(error)}`)
      })
  ctx.effect(
    () =>
      registry.subscribe(() => {
        origins.keep((botId) => table.get(botId) !== undefined)
        void forgetUndelivered()
      }),
    "bot-core: undelivered replies and message origins",
  )
  void forgetUndelivered()
  const outlets = createChannelOutlets({
    warn,
    undelivered: (entry) => {
      undelivered.record(entry).catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(`bot-core: could not record an undelivered reply: ${String(error)}`)
      })
    },
    now: Date.now,
  })
  const vaultsDomain = await storage.open(() => services.storageDomain.open(VAULTS_DOMAIN))
  const vaultStore = createVaultStore({
    queue: storage.queue(),
    vaultAccounts: vaultsDomain.table("accounts"),
    vaultGrants: vaultsDomain.table("grants"),
    vaultUses: vaultsDomain.table("uses"),
    vaultFingerprints: vaultsDomain.table("fingerprints"),
    vaultIncidents: vaultsDomain.table("incidents"),
    now: Date.now,
  })
  const vaultProviders = createVaultProviders()
  const vaultRecords = createVaultRecords({
    records: () => credentials(),
    random: (bytes) => randomBytes(bytes).toString("base64"),
  })
  const vaultSessions = createVaultSessions({
    store: vaultStore,
    providers: vaultProviders,
    records: vaultRecords,
    warn,
  })
  ctx.effect(() => () => vaultSessions.dispose(), "bot-core: password manager sessions")
  const vaultAvailability = createVaultAvailability()
  const vaultGuard = createVaultGuard({
    store: vaultStore,
    keys: async () => derivedGuardKeys(await vaultRecords.guardKeys()),
    digest: guardDigest,
    scanLimit: GUARD_SCAN_LIMIT,
    report: (incident) =>
      outlets.publish(incident.botId, { kind: "credential-incident", incident }),
    newId: () => `vinc-${randomUUID().replaceAll("-", "").slice(0, 12)}`,
    now: Date.now,
  })
  const vaultAccess = createVaultAccess({
    store: vaultStore,
    providers: vaultProviders,
    sessions: vaultSessions,
    guard: vaultGuard,
    availability: vaultAvailability,
    newId: () => `vuse-${randomUUID().replaceAll("-", "").slice(0, 12)}`,
    now: Date.now,
    warn,
  })
  const vaultChecks = createVaultChecks({
    guard: vaultGuard,
    sessionOf: (agentId) => host.agents.get(agentId)?.session.id,
    warn,
  })
  const vaultRows = createVaultRows<LiveAgent>({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    agent: (agentId) => host.agents.get(agentId),
    botOf: sessionBotOf,
    checks: vaultChecks,
    access: vaultAccess,
    store: vaultStore,
  })
  new BotVaultsRemoteService(
    ctx,
    createVaultPanel({
      store: vaultStore,
      providers: vaultProviders,
      sessions: vaultSessions,
      records: vaultRecords,
      access: vaultAccess,
      availability: vaultAvailability,
      guard: vaultGuard,
      fillers: () =>
        connectorCatalog
          .list()
          .filter((connector) => connector.tools.some((tool) => tool.vault === true))
          .map((connector) => ({ id: connector.id, name: connector.name })),
      onFillersChange: (listener) => connectorCatalog.subscribe(listener),
      exists: (botId) => table.get(botId) !== undefined,
      newId: (prefix) => `${prefix}-${randomUUID().replaceAll("-", "").slice(0, 12)}`,
      now: Date.now,
      deadline: (ms) => AbortSignal.timeout(ms),
    }),
  )
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    if (event.type !== "assistant/message") return
    const agent = host.agents.get(session.id)
    const botId = agent === undefined ? registry.botOfSession(session.id) : sessionBotOf(agent)
    if (botId === undefined) return
    const { message } = event.data as AssistantMessageData
    void vaultChecks.assistantMessage(botId, session.id, message.content)
  })
  const shieldContext = <T>(botId: string, value: T, tool?: string) =>
    vaultGuard.shield({ botId, ...(tool === undefined ? {} : { tool }) }, "bot-context", value)
  const isLegacyMain = (sessionId: string): boolean => {
    for (const [, record] of table.entries()) {
      if (record.mainSessionId === sessionId) return !mainOnBotPreset(record)
    }
    return false
  }
  const presetOf = (agent: LiveAgent) => host.agentPresets.composedPreset(agent.ctx)
  const scoped = (agent: LiveAgent) => (agent.ctx as unknown as ScopedTools).tools
  const parentOf = (agent: LiveAgent) => {
    const parent = agent.session.header.parentSession
    return parent === undefined ? undefined : host.agents.get(parent)
  }
  const peersDomain = await storage.open(() => services.storageDomain.open(PEERS_DOMAIN))
  const peerStore = createPeerStore({
    queue: storage.queue(),
    peerGroups: peersDomain.table("groups"),
    peerMembers: peersDomain.table("members"),
    peerMessages: peersDomain.table("messages"),
    keptMessages: PEER_MESSAGES_KEPT,
  })
  await peerStore.repair()
  const peerBot = (botId: string): PeerBot => {
    const listed = registry.get(botId)
    if (listed !== undefined) return { state: "listed", name: listed.name }
    const creating = registry.creating().find((bot) => bot.id === botId)
    return creating === undefined
      ? { state: "missing" }
      : { state: "creating", name: creating.name }
  }
  const peerGroups = createPeerGroups({
    store: peerStore,
    bot: peerBot,
    newId: () => `grp-${randomBytes(6).toString("hex")}`,
    now: Date.now,
  })
  const managedDomain = await storage.open(() =>
    services.storageDomain.open(MANAGED_SESSIONS_DOMAIN),
  )
  const managedStore = createManagedStore({
    managedSessions: managedDomain.table("sessions"),
    relays: managedDomain.table("relays"),
    queue: storage.queue(),
  })
  const rootSessionOf = (agentId: string): string => {
    let root = host.agents.get(agentId)
    if (root === undefined) return agentId
    for (let depth = 0; root.session.header.origin === "subagent"; depth += 1) {
      const parent = parentOf(root)
      if (parent === undefined || depth >= MAX_DELEGATION_DEPTH) return root.id
      root = parent
    }
    return root.id
  }
  const turnParties = createTurnParties({
    tracked: turnsTracked({
      botOfSession: (sessionId) => registry.botOfSession(sessionId),
      managed: (sessionId) => managedStore.get(sessionId),
      rootOf: rootSessionOf,
    }),
    relayOf: (requestId) => managedStore.relay(requestId)?.peerMessages,
    parentOf(sessionId) {
      const header = host.agents.get(sessionId)?.session.header
      return header?.origin === "subagent" ? header.parentSession : undefined
    },
  })
  events.on("session/event", (session: { id: string }, event: SessionEventLike) =>
    turnParties.sessionEvent(session.id, event),
  )
  const turnOfAgent = (agentId: string) => turnParties.current(rootSessionOf(agentId))
  const peerTurnOf = (agentId: string) => peerDerived(turnOfAgent(agentId))
  const peerOriginOfAgent = (agentId: string) =>
    peerOriginOf(peerGroups.state(), turnOfAgent(agentId))
  const peerNameOf = (botId: string | undefined) =>
    botId === undefined ? undefined : registry.get(botId)?.name
  const listedBotName = (botId: string) => {
    const listed = registry.get(botId)
    if (listed === undefined) throw new Error(`bot "${botId}" is not listed`)
    return listed.name
  }
  const peerMachineStopped = (botId: string) =>
    peerMachineOf(environments.status(botId)) === "stopped"

  const hostTools = host.tools
  const toolViews = createToolViewKeeper()
  const isolation = createIsolation<LiveAgent>({
    presetOf,
    sessionOf,
    isBot: (botId) => realizer.isBot(botId),
    registration: (botId) => realizer.registration(botId),
    parentOf,
    globalTools: () => hostTools.getAll(),
    visibleTools: (agent) => toolViews.viewOf(agent)?.visible(agent),
    offeredTools: (agent) => toolViews.offered(agent),
    restrict: (agent, deny) => scoped(agent).restrict({ deny: [...deny] }),
    guard: (agent, guard) =>
      scoped(agent).guard((execution) =>
        guard({
          name: execution.name,
          direct: execution.parent === undefined,
          definition: execution.definition,
        }),
      ),
    agents: () => host.agents.list(),
    label: (agent) => agent.id,
    warn,
  })
  ctx.effect(() => () => isolation.dispose(), "bot-core: bot tool isolation")
  ctx.effect(() => toolViews.subscribe(() => isolation.resync()), "bot-core: bot tool views")

  type DshSession = Parameters<typeof setSandboxMode>[0]
  const permissions = createBotPermissions<LiveAgent["session"]>({
    sandboxOverride: (session) => services.sandboxPolicy.overrideOf(session),
    approvalOverride: (session) => services.approval.overrideOf(session),
    setSandboxMode: (session, mode) => setSandboxMode(session as unknown as DshSession, mode),
    setApprovalPolicy: (session, policy) =>
      setApprovalPolicy(session as unknown as DshSession, policy),
  })
  let permissionCatalog: PermissionCatalog | undefined
  ctx.inject(["permissionPresets"], (presetsCtx) => {
    const { permissionPresets } = presetsCtx as unknown as PermissionPresetServices
    presetsCtx.effect(
      () => permissions.attachPresets(permissionPresets),
      "bot-core: permission presets",
    )
    presetsCtx.effect(() => {
      permissionCatalog = permissionPresets
      return () => {
        if (permissionCatalog === permissionPresets) permissionCatalog = undefined
      }
    }, "bot-core: permission presets of Workspace grants")
  })
  const pinPermission = (agent: LiveAgent) => {
    if (isolation.verdict(agent).kind === "bot") permissions.pin(agent.session)
  }
  const repinPermission = (agent: LiveAgent) => {
    try {
      pinPermission(agent)
    } catch (error) {
      warn(`bot-core: could not set the permission of "${agent.id}": ${String(error)}`)
    }
  }

  const placement = createPlacementKeeper<LiveAgent>({
    presetOf,
    sessionBotOf,
    exempt: (agent) => isLegacyMain(agent.id),
    ready: (botId) => realizer.registration(botId) !== undefined,
    select: (agent, presetId) => host.agentPresets.select(agent, presetId),
    label: (agent) => agent.id,
    warn,
  })

  let reconcileContinued: (sessionId: string) => void = () => {}

  events.on("agent/created", async ({ agent }: { agent: LiveAgent }) => {
    isolation.created(agent)
    pinPermission(agent)
    const header = agent.session.header
    const botId = botOfPresetId(header.agentPreset, (id) => table.get(id) !== undefined)
    if (
      botId !== undefined &&
      header.origin !== "subagent" &&
      header.parentSession === undefined &&
      !creating.has(agent.id)
    ) {
      const membership: SessionMembership =
        header.isSeeded === true && mainForks.forking(botId) ? { startedBy: "main" } : {}
      registry.adopt(botId, agent.id, membership).catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(
          `bot-core: could not record session "${agent.id}" as bot "${botId}"'s: ${String(error)}`,
        )
      })
    }
    const mainOf = registry.botOfMain(agent.id)?.id
    if (mainOf !== undefined) {
      const applied = mainModels.apply(mainOf).catch((error: unknown) => {
        warn(`bot-core: could not apply the main model of bot "${mainOf}": ${String(error)}`)
      })
      await Promise.race([applied, sleep(MAIN_MODEL_WAIT_MS)])
    }
    later(() => {
      placement.check(agent)
      reconcileContinued(agent.id)
    }, 0)
  })
  events.on("tools/change", () => isolation.resync())
  events.on("agent-preset/selected", (sessionId: string) => {
    isolation.resync()
    const agent = host.agents.get(sessionId)
    if (agent === undefined) return
    repinPermission(agent)
    placement.check(agent)
  })
  isolation.resync()
  for (const agent of host.agents.list()) repinPermission(agent)
  for (const botId of botIds()) applyMainModel(botId)

  const fsOf = (agent: LiveAgent, botId: string): EnvironmentFs | undefined => {
    const wanted = botPresetId(botId)
    const preset = presetOf(agent)
    if (preset !== undefined) {
      return preset === wanted ? host.agentPresets.serviceFor(agent, "fs") : undefined
    }
    const parent = parentOf(agent)
    return parent !== undefined && presetOf(parent) === wanted
      ? host.agentPresets.serviceFor(parent, "fs")
      : undefined
  }
  events.on(
    "working-directory/access",
    createWorkingDirectoryAccess<LiveAgent>({
      sessionOf,
      fsOf,
      current: (agent) => services.workingDirectory.get(agent.session),
      original: (agent) => agent.session.header.cwd,
      workspace: () => environments.current()?.workspace,
      commit(agent, directory, notice, signal) {
        signal.throwIfAborted()
        agent.ctx.fiber.assertActive()
        agent.session.append("workspace-root/change", { cwd: directory })
        try {
          agent.inject(
            createUserMessage({
              content: [{ type: "text", text: notice }],
              source: { kind: "working-directory" },
            }),
          )
        } catch (error) {
          warn(
            `bot-core: committed the working directory ${JSON.stringify(directory)} of "${agent.id}", but could not queue its notice: ${String(error)}`,
          )
        }
      },
    }),
    { prepend: true },
  )

  events.on("schedule/resolve-agent", async (sessionId: string, next: () => Promise<unknown>) => {
    try {
      const remaining = startedAt + RESUME_WAIT_MS - Date.now()
      const botId = remaining > 0 ? registry.botOfSession(sessionId) : undefined
      if (botId !== undefined) {
        const ready = registered
          .catch(() => undefined)
          .then(() => realizer.settled(botId, remaining))
        await Promise.race([ready, sleep(remaining)])
      }
    } catch (error) {
      warn(`bot-core: could not wait for the preset of session "${sessionId}": ${String(error)}`)
    }
    return next()
  })

  ctx.effect(
    () =>
      registry.subscribe(() => {
        void realizer.refreshAll()
        void environments.sync()
      }),
    "bot-core: bot preset sync",
  )

  for (const [id, record] of table.entries()) {
    if (record.mainSessionId !== undefined && !mainOnBotPreset(record)) {
      warn(
        `bot-core: the Main session of bot "${record.name}" (${id}) predates bot presets; it runs the deployment's default Agent preset outside the bot's environment, so it is locked down (no tool runs) and cannot be moved onto the bot preset. Sessions started from the bot (Bot.createSession, the bot's New session) use the bot preset.`,
      )
    }
  }

  const repair = (ids: Iterable<string>) => {
    registry.repairMains(ids).catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(`bot-core: could not start a missing Main session: ${String(error)}`)
    })
  }
  const needsMain = (botId: string) => {
    const record = table.get(botId)
    return record !== undefined && record.mainSessionId === undefined
  }
  ctx.effect(
    () =>
      realizer.subscribe((botId) => {
        isolation.resync()
        if (realizer.registration(botId) === undefined) return
        if (needsMain(botId)) repair([botId])
        for (const agent of host.agents.list()) {
          if (sessionBotOf(agent) === botId) placement.check(agent)
        }
      }),
    "bot-core: bot preset changes",
  )
  void registered.then(() =>
    repair(botIds().filter((botId) => realizer.registration(botId) !== undefined)),
  )

  const presetState = (botId: string): BotPresetState | undefined => {
    const state = realizer.state(botId)
    const record = table.get(botId)
    if (state === undefined || record === undefined) return state
    return record.mainSessionId !== undefined && !mainOnBotPreset(record)
      ? { ...state, legacyMain: true }
      : state
  }

  const allowedPlugins = () => {
    const names = new Set(config.allowedPlugins)
    for (const template of catalog.list()) pluginNamesOf(template.plugins, names)
    return names
  }
  const inbound = (change: BotPresetChange): { template?: string; overlay?: BotOverlay } => ({
    ...(change.template === undefined ? {} : { template: change.template }),
    ...(change.overlay === undefined
      ? {}
      : { overlay: parseOverlay(change.overlay, { allowedPlugins: allowedPlugins() }) }),
  })
  const presetConfigurator = createPresetConfigurator({
    source: (botId) => table.get(botId),
    parse: inbound,
    store: (botId, change, validate) => registry.setPreset(botId, change, validate),
    check: (botId, source) => realizer.check(botId, source),
    preview: (botId, source) => realizer.preview(botId, source),
    prepare: (bot) => environments.prepare(bot),
    reconcile: (botId) => environments.reconcile(botId),
    refresh: (botId) => realizer.refresh(botId, { retry: true }),
    state: presetState,
  })

  const environmentServices = createEnvironmentFilesKeeper<BotEnvironmentServices>()
  const environmentOf = (botId: string) => {
    const token = realizer.registration(botId)?.revisionToken
    if (token === undefined) return undefined
    const services = environmentServices.get(botId, token)
    const fs = services?.fs()
    if (services === undefined || fs === undefined) return undefined
    return { fs, subprocess: services.subprocess(), tcp: services.tcp() }
  }
  const workspaceFiles = createWorkspaceFiles({
    fsOf: (botId) => environmentOf(botId)?.fs as WritableFileSystem | undefined,
    workspace: () => environments.current()?.workspace,
    version: WORKSPACE_FILES_VERSION,
    placed: (botId) => registry.workspaceFilesOf(botId),
    mark: (botId, version) => registry.markWorkspaceFiles(botId, version),
  })
  const notesPlaceOf = (botId: string, token: string): NotesPlace | undefined => {
    const fs = environmentServices.get(botId, token)?.fs()
    const workspace = environments.current()?.workspace
    return fs === undefined || workspace === undefined
      ? undefined
      : { fs: fs as NotesFileSystem, workspace }
  }
  const newNoteId = () => uuidv7(Date.now(), randomBytes(10))
  const reviewSessions = createReviewSessions()
  const curatorSessions = createCuratorSessions()
  const sessionKinds: SessionKindDeps = {
    isMain: (botId, sessionId) => table.get(botId)?.mainSessionId === sessionId,
    isScheduleRun: (botId, sessionId) => scheduleStore.runOfSession(sessionId)?.botId === botId,
    isRecorded: (botId, sessionId) => registry.botOfSession(sessionId) === botId,
    reviewed(botId, sessionId) {
      const review = reviewSessions.get(sessionId)
      return review?.botId === botId ? review.kind : undefined
    },
    curating: (botId, sessionId) => curatorSessions.get(sessionId)?.botId === botId,
    isStartedByMain: (botId, sessionId) =>
      registry.botOfSession(sessionId) === botId && registry.startedByMain(sessionId),
  }
  const sessionCaller = createSessionCaller<LiveAgent>({
    current: (botId, token) => realizer.registration(botId)?.revisionToken === token,
    agent: (agentId) => host.agents.get(agentId),
    botOf: (agent) => sessionBotOf(agent),
    reviewing: (agentId) => reviewSessions.get(agentId) !== undefined,
    kind: sessionKinds,
  })
  const botNotes = createBotNotes<LiveAgent>({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    agent: (agentId) => host.agents.get(agentId),
    botOf: (agent) => sessionBotOf(agent),
    kind: sessionKinds,
    placeOf: notesPlaceOf,
    tools: createNoteTools({ newId: newNoteId }),
    shield: (botId, text) => shieldContext(botId, text),
    peerTurn: peerTurnOf,
  })
  ctx.effect(
    () => registry.subscribe(() => botNotes.forget((botId) => table.get(botId) !== undefined)),
    "bot-core: notes of bots",
  )
  const initialNotes = createInitialNotes({
    placeOf(botId) {
      const token = realizer.registration(botId)?.revisionToken
      return token === undefined ? undefined : notesPlaceOf(botId, token)
    },
    withNotes: (botId, work) => botNotes.withNotes(botId, work),
    newId: newNoteId,
    version: INITIAL_NOTES_VERSION,
    placed: (botId, version) => registry.hasInitialNotes(botId, version),
    mark: (botId, version) => registry.markInitialNotes(botId, version),
  })
  const initialPlacements = [
    {
      what: "the initial AGENTS.md, SOUL.md and HEARTBEAT.md",
      placed: (botId: string) => registry.workspaceFilesOf(botId) === WORKSPACE_FILES_VERSION,
      ensure: (botId: string, signal: AbortSignal) => workspaceFiles.ensure(botId, signal),
    },
    {
      what: "the initial notes Owner and Now",
      placed: (botId: string) => registry.hasInitialNotes(botId, INITIAL_NOTES_VERSION),
      ensure: (botId: string, signal: AbortSignal) => initialNotes.ensure(botId, signal),
    },
  ] as const
  const placeWorkspaceFiles = async (botId: string) => {
    const signal = AbortSignal.timeout(WORKSPACE_FILES_TIMEOUT_MS)
    for (const placement of initialPlacements) {
      await placement.ensure(botId, signal).catch((error: unknown) => {
        warn(`bot-core: could not place ${placement.what} of bot "${botId}": ${String(error)}`)
      })
    }
  }
  const placeMissingWorkspaceFiles = (botId: string) => {
    if (table.get(botId)?.mainSessionId === undefined) return
    if (initialPlacements.every((placement) => placement.placed(botId))) return
    if (environmentOf(botId) === undefined) return
    void placeWorkspaceFiles(botId)
  }
  ctx.effect(
    () => environmentServices.subscribe(placeMissingWorkspaceFiles),
    "bot-core: initial workspace files (attached file systems)",
  )
  ctx.effect(
    () => realizer.subscribe(placeMissingWorkspaceFiles),
    "bot-core: initial workspace files (registered presets)",
  )
  ctx.effect(
    () => environments.subscribe(placeMissingWorkspaceFiles),
    "bot-core: initial workspace files (environment changes)",
  )
  const files = createBotFiles({
    botOfSession(sessionId) {
      const botId = registry.botOfSession(sessionId)
      return botId !== undefined && table.get(botId) !== undefined ? botId : undefined
    },
    environmentOf(botId) {
      const environment = environmentOf(botId)
      return environment === undefined
        ? undefined
        : {
            fs: environment.fs as EnvironmentFileSystem,
            subprocess: environment.subprocess as EnvironmentSubprocess | undefined,
          }
    },
    workspace: () => environments.current()?.workspace,
    limits: config.files,
    deadline: (ms) => AbortSignal.timeout(ms),
    warn,
  })
  registerRemoteContract(services.typert)
  new BotFilesRemoteService(ctx, files)
  const notesPanel = createNotesPanel({
    botOfSession(sessionId) {
      const botId = registry.botOfSession(sessionId)
      return botId !== undefined && table.get(botId) !== undefined ? botId : undefined
    },
    placeOf(botId) {
      const token = realizer.registration(botId)?.revisionToken
      return token === undefined ? undefined : notesPlaceOf(botId, token)
    },
    notes: botNotes,
    timeZone: (botId) => registry.timezoneOf(botId),
    today: (botId) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: registry.timezoneOf(botId),
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(Date.now()),
    deadline: () => AbortSignal.any([AbortSignal.timeout(NOTES_READ_LIMIT_MS), unload.signal]),
  })
  ctx.effect(() => () => notesPanel.dispose(), "bot-core: notes panel")
  for (const source of [environmentServices, realizer, environments]) {
    ctx.effect(
      () => source.subscribe((botId: string) => notesPanel.environmentChanged(botId)),
      "bot-core: notes panel (environment changes)",
    )
  }
  new BotNotesRemoteService(ctx, notesPanel)
  new BotWebRemoteService(
    ctx,
    createWebPanel({
      state: webState,
      store: webStore,
      tester: createWebTester({ deadline: (ms) => AbortSignal.timeout(ms) }),
    }),
    (listener) => webState.subscribe(listener),
  )

  const channelCatalog = createChannelCatalog()
  const welcomeChannels = createWelcomeChannels({ catalog: channelCatalog })
  ctx.effect(() => () => welcomeChannels.dispose(), "bot-core: the welcome guide's channels")
  let interactionOpened: (sessionId: string, interaction: BotInteraction) => void = () => {}
  let managedWorkspaceBot: (sessionId: string) => string | undefined = () => undefined
  let mainAnsweredWorkspace: (sessionId: string) => string | undefined = () => undefined
  let dshWaits: {
    question(
      request: DshQuestionRequest<LiveAgent>,
      next: () => Promise<DshQuestionAnswer>,
    ): Promise<DshQuestionAnswer>
    approval(
      request: DshApprovalRequest<LiveAgent>,
      next: () => Promise<DshApprovalOutcome>,
    ): Promise<DshApprovalOutcome>
  } = { question: (_request, next) => next(), approval: (_request, next) => next() }
  const answersDomain = await storage.open(() => services.storageDomain.open(ANSWERS_DOMAIN))
  const answeredQuestions = createAnsweredQuestions({
    queue: storage.queue(),
    storedAnswers: answersDomain.table("answers"),
    now: Date.now,
  })
  const questionCalls = createQuestionCalls()
  events.on("session/event", (session: { id: string }, event: SessionLogEvent) =>
    questionCalls.follow(session.id, event),
  )
  const interactions = createInteractionBoard({
    newId: () => randomUUID().replaceAll("-", "").slice(0, 10),
    publish: (botId, output) => outlets.publish(botId, output),
    opened: (place, interaction) => interactionOpened(place.sessionId, interaction),
    answered: (place, interaction, by) => {
      if (interaction.kind !== "question") return
      const callId = questionCalls.callIdOf(
        place.sessionId,
        interaction.questions.map((question) => question.id),
      )
      if (callId === undefined) return
      const record: AnswerInput =
        by.via === "channel"
          ? { sessionId: place.sessionId, callId, via: "channel", channelId: by.channelId }
          : { sessionId: place.sessionId, callId, via: by.via }
      answeredQuestions.record(place.botId, record).catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(`bot-core: could not record who answered question "${callId}": ${String(error)}`)
      })
    },
  })
  const placeOfRoot = (agent: LiveAgent): InteractionPlace | undefined => {
    const botId = sessionBotOf(agent)
    if (botId === undefined || agent.session.header.origin === "subagent") return undefined
    return { botId, sessionId: agent.id, main: table.get(botId)?.mainSessionId === agent.id }
  }
  const placeOfQuestion = (agent: LiveAgent): InteractionPlace | undefined => {
    const place = placeOfRoot(agent)
    if (place !== undefined || agent.session.header.origin === "subagent") return place
    const botId = mainAnsweredWorkspace(agent.id)
    return botId === undefined ? undefined : { botId, sessionId: agent.id, main: false }
  }
  const approvals = createApprovalAnswerer<LiveAgent>({
    board: interactions,
    place(agent) {
      let root = agent
      for (let depth = 0; root.session.header.origin === "subagent"; depth += 1) {
        const parent = parentOf(root)
        if (parent === undefined || depth >= MAX_DELEGATION_DEPTH) return undefined
        root = parent
      }
      const place = placeOfRoot(root)
      return place === undefined || sessionBotOf(agent) !== place.botId
        ? undefined
        : { place, delegated: root !== agent }
    },
  })
  events.on(
    "approval/request",
    (request: DshApprovalRequest<LiveAgent>, next: () => Promise<DshApprovalOutcome>) =>
      approvals.answer(request, () => dshWaits.approval(request, next)),
    { prepend: true },
  )
  ctx.inject(["userQuestions", "sessionProjections"], (questionsCtx) => {
    const dsh = questionsCtx as unknown as UserQuestionsServices
    const tracker = createContinuedQuestions({
      board: interactions,
      placeOf(sessionId) {
        const agent = host.agents.get(sessionId)
        return agent === undefined ? undefined : placeOfQuestion(agent)
      },
      rows(sessionId) {
        const agent = host.agents.get(sessionId)
        if (agent === undefined) return undefined
        return dsh.sessionProjections.snapshot(agent.session, ["userQuestions"]).values
          .userQuestions?.active
      },
      async reply(sessionId, callId, answer) {
        const resolved = await services.sessionController.resolveAgent(sessionId)
        if ("error" in resolved) throw resolved.error
        const agent = host.agents.get(sessionId)
        if (agent === undefined) throw new Error("the bot session could not be resumed")
        return dsh.userQuestions.answer(agent, callId, answer)
      },
    })
    const claims = new AbortController()
    const questions = createQuestionAnswerer<LiveAgent>({
      board: interactions,
      continued: tracker,
      place: placeOfQuestion,
      async claim(agent, callId) {
        const iterator = dsh.userQuestions
          .attachWait(agent, callId, claims.signal)
          [Symbol.asyncIterator]()
        const first = await iterator.next()
        if (first.done === true) return undefined
        return {
          remainingMs: first.value.remainingMs,
          release: () => {
            iterator.return?.().catch((error: unknown) => {
              warn(`bot-core: could not release a question's wait: ${String(error)}`)
            })
          },
        }
      },
      now: Date.now,
      later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    })
    questionsCtx.effect(
      () => () => {
        questions.delegateAll()
        claims.abort()
      },
      "bot-core: DSH's questions",
    )
    const questionEvents = questionsCtx as unknown as HostEvents
    questionEvents.on(
      "user-questions/request",
      (request: DshQuestionRequest<LiveAgent>, next: () => Promise<DshQuestionAnswer>) =>
        questions.answer(request, () => dshWaits.question(request, next)),
      { prepend: true },
    )
    questionsCtx.effect(
      () =>
        dsh.sessionProjections.onChanged((session, key) => {
          if (key === "userQuestions") tracker.reconcile(session.id)
        }),
      "bot-core: continued questions",
    )
    questionEvents.on(
      "agent/inbox/discarded",
      ({
        agent,
        message,
      }: {
        agent: LiveAgent
        message: { source: { kind: string; callId?: string } }
      }) => {
        const { source } = message
        if (source.kind === "user-question-reply" && source.callId !== undefined) {
          tracker.released(agent.id, source.callId)
        }
      },
    )
    questionsCtx.effect(() => {
      reconcileContinued = (sessionId) => tracker.reconcile(sessionId)
      return () => {
        reconcileContinued = () => {}
      }
    }, "bot-core: continued questions of resumed sessions")
    for (const agent of host.agents.list()) tracker.reconcile(agent.id)
  })
  new BotInteractionsRemoteService(
    ctx,
    createInteractionPanel({
      board: interactions,
      isBotSession(sessionId) {
        const botId = registry.botOfSession(sessionId) ?? managedWorkspaceBot(sessionId)
        return botId !== undefined && table.get(botId) !== undefined
      },
      channelName: (channelId) => channelCatalog.get(channelId)?.name,
      now: Date.now,
    }),
    (listener) => interactions.subscribe(listener),
  )
  const mainSessionRefusal =
    (tool: string, sessions: readonly ["main"]) =>
    (botId: string, token: string, agentId: string): string | undefined => {
      const caller = sessionCaller(botId, token, agentId, tool)
      if (caller.kind === "refused") return caller.reason
      return (sessions as readonly BotSessionKind[]).includes(caller.kind)
        ? undefined
        : `${tool} works only in the bot's Main session, the conversation its channels are connected to (not in other sessions or subagents)`
    }
  const turnSilence = createTurnSilence()
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    const boundary = turnBoundaryOf(event)
    if (boundary !== undefined) turnSilence.follow(session.id, boundary)
  })
  const silencer = createSilencer({
    refusal: mainSessionRefusal("stay_silent", STAY_SILENT_SESSIONS),
    silence: turnSilence,
  })
  const noticesDomain = await storage.open(() => services.storageDomain.open(NOTICES_DOMAIN))
  let imageServices: () => ImageServices | undefined = () => undefined
  let imageReads: AttachmentReads["attachments"] | undefined
  ctx.inject(["attachments"], (readsCtx) => {
    const { attachments } = readsCtx as unknown as AttachmentReads
    readsCtx.effect(() => {
      imageReads = attachments
      return () => {
        imageReads = undefined
      }
    }, "bot-core: attachments of the Main view and of managed sessions")
  })
  ctx.inject(["attachments", "llm"], (imagesCtx) => {
    const dsh = imagesCtx as unknown as ImageServices
    imagesCtx.effect(() => {
      imageServices = () => ({ attachments: dsh.attachments, llm: dsh.llm })
      return () => {
        imageServices = () => undefined
      }
    }, "bot-core: images of connector results")
  })
  const environmentGenerations = new Map<string, number>()
  const environmentState = (botId: string): EnvironmentState => {
    const status = environments.status(botId)
    if (!status.ready) return { ready: false, reason: status.problem }
    const token = realizer.registration(botId)?.revisionToken
    const ensured = environments.ensured(botId)
    if (token === undefined || ensured === undefined || environmentOf(botId) === undefined) {
      return { ready: false, reason: "the bot's preset is not registered yet" }
    }
    return {
      ready: true,
      generation: `${token}:${environmentGenerations.get(botId) ?? 0}`,
    }
  }
  const botConnectorEnvironment = (botId: string) =>
    createConnectorEnvironment({
      access() {
        const subprocess = environmentOf(botId)?.subprocess
        const workspace = environments.current()?.workspace
        return subprocess === undefined || workspace === undefined
          ? undefined
          : { subprocess: subprocess as ConnectorSubprocess, workspace }
      },
      workspace: environments.current()?.workspace ?? "",
      deadline: (ms) => AbortSignal.timeout(ms),
    })
  const botOfRecord = (botId: string) => {
    const record = table.get(botId)
    return record === undefined ? undefined : { id: botId, name: record.name }
  }
  const attachments = createConnectorAttachments({ warn })
  const statuses = createConnectorStatuses({
    catalog: connectorCatalog,
    settings: connectorSettings,
    warn,
  })
  const connectorRuns = createConnectorRuns({
    bot: botOfRecord,
    workspace(workspaceId) {
      const workspace = services.workspaceRegistry.list().find((entry) => entry.id === workspaceId)
      return workspace === undefined ? undefined : { id: workspace.id, title: workspace.title }
    },
    settings: connectorSettings,
    environment: botConnectorEnvironment,
    workspaceFiles: (sessionId) =>
      workspaceConnectorFiles(
        {
          fs: () => hostFs,
          directory(agentId) {
            const agent = host.agents.get(agentId)
            if (agent === undefined) throw new Error(`the session "${agentId}" is not running`)
            return services.workingDirectory.get(agent.session)
          },
          writing: () => workspaceWrites,
        },
        sessionId,
      ),
    attachments,
    images: (sessionId, signal) =>
      createRunImages(
        {
          services: () => imageServices(),
          route(agentId) {
            const current = host.agents.get(agentId)?.model.current()
            return current === undefined
              ? undefined
              : { provider: current.provider, model: current.model }
          },
          newId: () => `img-${randomUUID().replaceAll("-", "").slice(0, 10)}`,
        },
        sessionId,
        signal,
      ),
    connection: connectionOf,
    senders: (connectionId) => senderPolicies.senders(connectionId),
    vault: (context) => vaultAccess.forRun(context),
  })
  const readiness = createConnectorReadiness({
    catalog: connectorCatalog,
    settings: connectorSettings,
    bots: botIds,
    exists: (botId) => table.get(botId) !== undefined,
    environment: environmentState,
    accounts: (botId, connector) => connectorAccounts.problem(botSubject(botId), connector),
    context: (botId, connector, signal) => connectorRuns.context(botId, connector, signal),
    now: Date.now,
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    warn,
  })
  const applySpec = (botId: string) => {
    const spec = specStore.get(botId)
    if (spec === undefined) return
    const status = environments.status(botId)
    if (!status.ready && status.pending !== true) {
      environments.retry(botId)
      return
    }
    const ensured = environments.ensured(botId)
    if (ensured !== undefined && !sameEnvironmentSpec(ensured.spec, spec))
      environments.reconcile(botId)
  }
  const connectorStreams = createConnectorStreams({
    catalog: connectorCatalog,
    readiness,
    exists: (botId) => table.get(botId) !== undefined,
    context: (botId, connector, signal) => connectorRuns.context(botId, connector, signal),
  })
  ctx.effect(() => {
    const offs = [
      environments.subscribe((botId) => {
        if (environments.status(botId).ready) {
          environmentGenerations.set(botId, (environmentGenerations.get(botId) ?? 0) + 1)
          applySpec(botId)
        }
        readiness.sync(botId)
      }),
      environmentServices.subscribe((botId) => readiness.sync(botId)),
      realizer.subscribe((botId) => readiness.sync(botId)),
      connectorCatalog.subscribe(() => readiness.sync()),
      connectorSettings.subscribe((subject) => {
        if (subject.kind === "bot") readiness.sync(subject.botId)
      }),
      specStore.subscribe(applySpec),
      readiness.subscribe((botId, connectorId) => {
        if (readiness.state(botId, connectorId).state !== "ready") {
          attachments.release(botId, connectorId)
          connectorStreams.release(botId, connectorId)
        }
      }),
      connectionStore.subscribe(() => readiness.sync()),
      managedStatus.subscribeReadiness(() => readiness.sync()),
    ]
    return () => {
      for (const off of offs) off()
    }
  }, "bot-core: connector readiness")
  const ledger = createConnectorLedger({
    actions: connectorsDomain.table("actions"),
    queue: storage.queue(),
    warn,
  })
  const outbox = createNoticeOutbox({
    queue: storage.queue(),
    notices: noticesDomain.table("notices"),
    shield: (botId, notice) => shieldContext(botId, notice),
    newId: () => randomUUID(),
    now: Date.now,
  })
  const broker = createConnectorBroker({
    catalog: connectorCatalog,
    shield: (botId, tool, value) => shieldContext(botId, value, tool),
    permissions: connectorPermissions,
    ledger,
    deadlines: createDeadlines({
      later: (ms, work) => later(work, ms),
      now: Date.now,
      maxDelayMs: MAX_TIMER_MS,
    }),
    readiness,
    runs: connectorRuns,
    accounts: connectorAccounts,
    exclusive: createExclusiveRuns(),
    operated: (botId, connector) =>
      operatedRequirement(connector, {
        get: (id) => connectorCatalog.get(id),
        status: (required) => statuses.read(botId, required),
      }),
    async notify(botId, notice) {
      await outbox.enqueue(botId, "connector", notice)
    },
    peerTurn(sessionId) {
      if (!peerTurnOf(sessionId)) return undefined
      return { peerName: peerNameOf(peerOriginOfAgent(sessionId)?.from) }
    },
    newId: () => `act-${randomUUID().replaceAll("-", "").slice(0, 10)}`,
    now: Date.now,
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    retentionMs: CONNECTOR_RETENTION_MS,
    warn,
  })
  const skillsDomain = await storage.open(() => services.storageDomain.open(SKILLS_DOMAIN))
  const skillStore = createSkillStore({
    queue: storage.queue(),
    skillHistory: skillsDomain.table("history"),
    skillUsage: skillsDomain.table("usage"),
    skillSettings: skillsDomain.table("settings"),
    skillMarks: skillsDomain.table("marks"),
    skillCuration: skillsDomain.table("curation"),
  })
  const skillsPlaceOf = (botId: string, token: string): SkillsPlace | undefined => {
    const fs = environmentServices.get(botId, token)?.fs()
    const workspace = environments.current()?.workspace
    return fs === undefined || workspace === undefined
      ? undefined
      : { fs: fs as SkillsFileSystem, workspace }
  }
  const registeredSkillsPlace = (botId: string) => {
    const token = realizer.registration(botId)?.revisionToken
    return token === undefined ? undefined : skillsPlaceOf(botId, token)
  }
  const dayIn = (botId: string, at: number) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: registry.timezoneOf(botId),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(at)
  const reviewableKind = (botId: string, sessionId: string): "main" | "web" | undefined => {
    if (reviewSessions.get(sessionId) !== undefined || curatorSessions.get(sessionId) !== undefined)
      return undefined
    const agent = host.agents.get(sessionId)
    if (agent === undefined || sessionBotOf(agent) !== botId) return undefined
    try {
      const kind = sessionKindOf(sessionKinds, botId, agent)
      return kind === "main" || kind === "web" ? kind : undefined
    } catch {
      return undefined
    }
  }
  const createReviewAgent = async (request: ReviewAgentRequest) => {
    const { route } = request
    const selection = {
      provider: route.provider,
      model: route.model,
      ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: route.reasoningEffort }),
    }
    const handle = await startSeededAgent(host, {
      sessionId: request.reviewId,
      agentOptions: { ...selection },
      meta: {
        cwd: request.cwd,
        agentPreset: request.agentPreset,
        parentSession: request.parentSession,
        origin: "subagent",
      },
      seed: request.seed,
      async setup(agentCtx, created) {
        installModelSelection(agentCtx)
        created.model.select(selection)
        ;(agentCtx as unknown as ScopedTools).tools.guard(onlySkillManage(REVIEW_REFUSAL))
        await host.agentPresets.mount(agentCtx, request.agentPreset)
      },
    })
    return {
      prompt(text: string, summary: string) {
        host.agents.withoutInitiator(() =>
          handle.agent.followup(
            createUserMessage({
              content: [{ type: "text", text }],
              source: { kind: "bot-skills", form: "notice", summary },
            }),
          ),
        )
      },
      dispose: () => handle.dispose(),
    }
  }
  const reviewRunner = createReviewRunner({
    source: (sessionId) => host.agents.get(sessionId),
    kind: reviewableKind,
    reviews: reviewSessions,
    newId: () => `session-${randomUUID()}`,
    create: createReviewAgent,
    later: (ms, work) => later(work, ms),
    limitMs: SKILL_REVIEW_LIMIT_MS,
  })
  const skillReviews = createSkillReviews({
    enabled: (botId) => skillStore.reviewEnabled(botId),
    idle(sessionId) {
      const agent = host.agents.get(sessionId)
      return (
        agent !== undefined &&
        agent.status === "idle" &&
        agent.inbox.nextTurn.length === 0 &&
        agent.inbox.nextStep.length === 0
      )
    },
    run: (botId, sessionId) => reviewRunner.run(botId, sessionId),
    later: (ms, work) => later(work, ms),
    warn,
  })
  ctx.effect(() => () => skillReviews.dispose(), "bot-core: skill reviews")
  const botSkills = createBotSkills<LiveAgent>({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    agent: (agentId) => host.agents.get(agentId),
    botOf: sessionBotOf,
    kind: sessionKinds,
    reviews: reviewSessions,
    placeOf: skillsPlaceOf,
    shield: (botId, value) => shieldContext(botId, value),
    history: {
      store: skillStore,
      newId: () => uuidv7(Date.now(), randomBytes(10)),
      now: Date.now,
      day: dayIn,
    },
    store: skillStore,
    stepped: (botId, sessionId) => skillReviews.stepped(botId, sessionId),
    peerTurn: peerTurnOf,
    now: Date.now,
    warn,
  })
  ctx.effect(
    () => registry.subscribe(() => botSkills.forget((botId) => table.get(botId) !== undefined)),
    "bot-core: skills of bots",
  )
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    reviewRunner.sessionEvent(session.id, event)
    if (event.type !== "turn/end") return
    const agent = host.agents.get(session.id)
    const botId = agent === undefined ? undefined : sessionBotOf(agent)
    if (botId !== undefined && reviewableKind(botId, session.id) !== undefined) {
      skillReviews.turnEnded(botId, session.id)
    }
  })
  events.on("agent/status", ({ agent, status }: { agent: { id: string }; status: string }) => {
    if (status === "running") skillReviews.busy(agent.id)
  })
  const scheduledTexts = (botId: string) =>
    scheduleStore
      .jobs(botId)
      .filter(isArmed)
      .flatMap((job) => [job.instruction, ...(job.check === undefined ? [] : [job.check.command])])
  const skillRetentions = createSkillRetentions({ store: skillStore, jobTexts: scheduledTexts })
  const skillPanel = createSkillPanel({
    skills: botSkills,
    store: skillStore,
    retentions: skillRetentions,
    placeOf: registeredSkillsPlace,
    exists: (botId) => table.get(botId) !== undefined,
    deadline: () => AbortSignal.any([AbortSignal.timeout(SKILL_READ_LIMIT_MS), unload.signal]),
  })
  ctx.effect(() => () => skillPanel.dispose(), "bot-core: skills panel")
  new BotSkillsRemoteService(ctx, skillPanel)
  const shownAs = (agentId: string) => reviewSessions.get(agentId)?.sessionId ?? agentId

  const mainsDomain = await storage.open(() => services.storageDomain.open(MAINS_DOMAIN))
  const mainStore = await openMainStore({
    queue: storage.queue(),
    mainSettings: mainsDomain.table("settings"),
    mainOverrides: mainsDomain.table("overrides"),
    mainActivity: mainsDomain.table("activity"),
  })
  let tokenMeter: TokenMeterServices["tokenMeter"] | undefined
  ctx.inject(["tokenMeter"], (meterCtx) => {
    const meter = (meterCtx as unknown as TokenMeterServices).tokenMeter
    meterCtx.effect(() => {
      tokenMeter = meter
      return () => {
        tokenMeter = undefined
      }
    }, "bot-core: token meter of Main sessions")
  })
  const mainStateOf = (agent: LiveAgent) => ({
    status: agent.status,
    inboxEmpty: agent.inbox.nextTurn.length === 0 && agent.inbox.nextStep.length === 0,
    usagePercent:
      tokenMeter === undefined
        ? undefined
        : usagePercentOf(tokenMeter.contextPressure(agent.session)),
  })
  const liveAgentOf = async (sessionId: string): Promise<LiveAgent> => {
    const resolved = await services.sessionController.resolveAgent(sessionId)
    if ("error" in resolved) throw resolved.error
    const agent = host.agents.get(sessionId)
    if (agent === undefined) throw new Error(`the session "${sessionId}" has no live Agent`)
    return agent
  }
  const mainBotOf = (botId: string) => {
    const bot = registry.get(botId)
    return bot === undefined
      ? undefined
      : { id: bot.id, name: bot.name, timezone: bot.timezone, mainSessionId: bot.mainSessionId }
  }
  const runMaintenanceTurn = async (sessionId: string, prompt: MainTurnPrompt) => {
    const ended = maintenanceTurns.expect(sessionId)
    try {
      const agent = await liveAgentOf(sessionId)
      host.agents.withoutInitiator(() =>
        agent.followup(
          createUserMessage({
            content: [{ type: "text", text: prompt.text }],
            source: { kind: "bot-main", form: "notice", summary: prompt.summary },
          }),
        ),
      )
    } catch (error) {
      maintenanceTurns.abandon(sessionId, String(error))
    }
    return ended
  }
  const compactors = createCompactorKeeper()
  const mainPreparations = createMainPreparations()
  ctx.effect(
    () =>
      mainPreparations.register(
        createMemoryFlush({
          enabled: (botId) =>
            effectiveMainRotation(mainStore.defaults(), mainStore.override(botId)).memoryFlush
              .enabled,
        }),
      ),
    "bot-core: memory write-out before Main maintenance",
  )
  const maintenanceTurns = createMaintenanceTurns()
  const mains = createMainController({
    bot: mainBotOf,
    bots: () => registry.list().flatMap((bot) => mainBotOf(bot.id) ?? []),
    store: mainStore,
    agentOf(sessionId) {
      const agent = host.agents.get(sessionId)
      return agent === undefined ? undefined : mainStateOf(agent)
    },
    resolve: async (sessionId) => mainStateOf(await liveAgentOf(sessionId)),
    openInteractions: (botId) => interactions.mainOf(botId).length,
    async compact(botId, sessionId, signal) {
      const agent = await liveAgentOf(sessionId)
      const token = realizer.registration(botId)?.revisionToken
      const compactor = token === undefined ? undefined : compactors.get(botId, token)
      if (compactor === undefined)
        throw new Error("the bot's registered preset holds no compaction")
      return compactor.compactNow(agent, signal)
    },
    createMain: (botId, title) => createMainSession({ id: botId, name: title }),
    async replaceMain(botId, expected, next, reason) {
      await registry.replaceMain(botId, expected, next, reason)
      origins.discard(botId)
      applyMainModel(botId)
    },
    archive: (sessionId) =>
      services.workspaceRegistry.archiveSession(sessionId, { stopActivity: true }),
    mainChanged: (botId) => delivery.mainChanged(botId),
    preparations: mainPreparations,
    runTurn: runMaintenanceTurn,
    now: Date.now,
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    deadline: (ms) => AbortSignal.any([AbortSignal.timeout(ms), unload.signal]),
    notReady: (error) => error instanceof BotPresetNotReadyError,
    maintenanceLimitMs: MAIN_MAINTENANCE_LIMIT_MS,
    retry: MAIN_MAINTENANCE_RETRY,
    warn,
  })
  ctx.effect(() => () => mains.dispose(), "bot-core: Main sessions")
  events.on("session/event", (session: LiveAgent["session"], event: SessionEventLike) => {
    maintenanceTurns.follow(session.id, event)
    if (event.type !== "turn/end" && event.type !== "compaction/end") return
    if (registry.botOfMain(session.id) === undefined) return
    mains.compactionsCounted(session.id, countCompactions(session.ownEvents()))
    if (event.type === "turn/end" && !maintenanceTurns.belongs(session.id, event)) {
      mains.turnEnded(session.id, Date.now())
    }
  })
  events.on("agent/status", ({ agent, status }: { agent: { id: string }; status: string }) => {
    if (status !== "idle") return
    maintenanceTurns.idled(agent.id)
    const bot = registry.botOfMain(agent.id)
    if (bot !== undefined) mains.poke(bot.id)
  })
  ctx.effect(() => interactions.subscribe(() => mains.pokeAll()), "bot-core: Main interactions")
  ctx.effect(() => registry.subscribe(() => mains.pokeAll()), "bot-core: Mains of bots")
  const mainPanel = createMainPanel({
    store: mainStore,
    controller: mains,
    main(botId) {
      const bot = registry.get(botId)
      return bot === undefined
        ? undefined
        : { sessionId: bot.mainSessionId, startedAt: bot.mainStartedAt }
    },
  })
  new BotMainsRemoteService(ctx, mainPanel, (listener) => {
    const offs = [
      mainStore.subscribe(() => listener()),
      mains.subscribe(() => listener()),
      registry.subscribe(listener),
    ]
    return () => {
      for (const off of offs) off()
    }
  })

  const delivery = createNoticeDelivery({
    outbox,
    admit: (botId, work) => mains.admit(botId, work),
    archived: (sessionId) => services.workspaceRegistry.archivedSessionIds.includes(sessionId),
    ready: (botId) =>
      registered.catch(() => undefined).then(() => realizer.settled(botId, NOTICE_READY_WAIT_MS)),
    async resolve(sessionId) {
      const resolved = await services.sessionController.resolveAgent(sessionId)
      if ("error" in resolved) throw resolved.error
      const agent = host.agents.get(sessionId)
      if (agent === undefined) throw new Error(`the session "${sessionId}" has no live Agent`)
      return noticeAgentOf(agent)
    },
    hand: (work) => host.agents.withoutInitiator(work),
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    retry: NOTICE_RETRY,
    warn,
  })
  const peerPairPauses = createPeerPairPauses({ now: Date.now })
  const peerNotices: PeerNotices = {
    enqueue: (botId, topic, notice, origin) =>
      outbox.enqueue(botId, topic, notice, origin === undefined ? undefined : { origin }),
    withdraw: (noticeId) => delivery.withdraw(noticeId),
  }
  const peerDelivery = createPeerDelivery({
    groups: peerGroups,
    store: peerStore,
    notices: peerNotices,
    exists: (botId) => table.get(botId) !== undefined,
    botName: (botId) => registry.get(botId)?.name,
    stopped: peerMachineStopped,
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    now: Date.now,
    warn,
  })
  ctx.effect(
    () => outbox.onDelivered((entry) => peerDelivery.delivered(entry)),
    "bot-core: delivered peer messages",
  )
  ctx.effect(() => () => peerDelivery.dispose(), "bot-core: peer message delivery")
  peerDelivery.start()
  const peerSend = createPeerSend({
    refusal: mainSessionRefusal("peer_send", PEER_TOOL_SESSIONS),
    groups: peerGroups,
    store: peerStore,
    pairPauses: peerPairPauses,
    turn: (agentId) => turnParties.current(agentId),
    botName: listedBotName,
    timezone: (botId) => registry.timezoneOf(botId),
    stopped: peerMachineStopped,
    shield: (botId, text) => shieldContext(botId, text),
    notices: peerNotices,
    track: (messageId) => peerDelivery.track(messageId),
    newId: () => randomBytes(5).toString("hex"),
    now: Date.now,
    warn,
  })
  ctx.effect(
    () => async () => {
      broker.dispose()
      delivery.dispose()
      readiness.dispose()
      connectorStreams.dispose()
      statuses.dispose()
      await attachments.dispose()
    },
    "bot-core: connector actions and notices",
  )

  const eventsDomain = await storage.open(() => services.storageDomain.open(EVENTS_DOMAIN))
  const eventStore = createEventStore({
    queue: storage.queue(),
    events: eventsDomain.table("events"),
    cursors: eventsDomain.table("cursors"),
    newId: () => `evt-${randomUUID().replaceAll("-", "").slice(0, 12)}`,
    now: Date.now,
    maxPerStream: EVENTS_PER_STREAM,
    retentionMs: EVENT_RETENTION_MS,
    unreadRetentionMs: UNREAD_EVENT_RETENTION_MS,
  })
  const shownEvents = visibleEvents(eventStore, {
    screened: (connectorId) => connectorCatalog.get(connectorId)?.senders !== undefined,
    policy: (connectionId) => senderStore.policy(connectionId),
  })
  const eventSubscribers = (connectionId: string, connector: { readonly id: string }) =>
    botIds().filter(
      (botId) =>
        connectionStore.isAssigned(botSubject(botId), connectionId) &&
        connectorSettings.delivery(botId, connector.id) !== "off",
    )
  const eventPoller = createEventPoller({
    catalog: connectorCatalog,
    connections: connectionStore,
    subscribers: eventSubscribers,
    store: eventStore,
    shield: (botId, events) => shieldContext(botId, events),
    screen: async (connectionId, connectorId, events) =>
      (await senderPolicies.screen(connectionId, connectorId, events)).deliver,
    connection: connectionOf,
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    deadline: (ms) => AbortSignal.timeout(ms),
    now: Date.now,
    warn,
  })
  const eventDelivery = createEventDelivery({
    store: shownEvents,
    delivery: (botId, connectorId) => connectorSettings.delivery(botId, connectorId),
    connectors: () =>
      connectorCatalog
        .list()
        .filter((connector) => connector.events !== undefined)
        .map((connector) => ({ id: connector.id, name: connector.name })),
    account: accountName,
    async enqueue(botId, notice) {
      await outbox.enqueue(botId, "event", notice)
    },
    newNonce: () => randomBytes(8).toString("hex"),
    later: (ms, work) => later(work, ms),
    batchMs: EVENT_BATCH_MS,
    warn,
  })
  const pruneEvents = () =>
    Promise.allSettled([
      eventStore.prune(
        (botId, connectorId, connectionId) =>
          table.get(botId) !== undefined &&
          connectionStore.isAssigned(botSubject(botId), connectionId) &&
          (connectorCatalog.get(connectorId) === undefined ||
            connectorSettings.delivery(botId, connectorId) !== "off"),
      ),
      eventStore.pruneCursors((connectionId) => connectionStore.get(connectionId) !== undefined),
      connectorPermissions.purge(subjectExists, (subject, connectionId) =>
        connectionStore.isAssigned(subject, connectionId),
      ),
    ]).then((results) => {
      for (const error of unexpectedFailures(results)) {
        warn(`bot-core: could not forget the events of removed accounts: ${String(error)}`)
      }
    })
  const pruneEventsLater = (): void => {
    later(() => {
      void pruneEvents()
      pruneEventsLater()
    }, EVENT_PRUNE_EVERY_MS)
  }
  ctx.effect(() => {
    const offs = [
      connectorCatalog.subscribe(() => eventPoller.sync()),
      connectionStore.subscribe(() => {
        eventPoller.sync()
        void pruneEvents()
      }),
      connectorSettings.subscribe((subject) => {
        void pruneEvents()
        if (subject.kind !== "bot") return
        eventPoller.sync()
        eventDelivery.sync(subject.botId)
      }),
      registry.subscribe(() => eventPoller.sync()),
      senderStore.subscribe(() => {
        for (const botId of botIds()) eventDelivery.sync(botId)
      }),
      connectionProviders.subscribe(loadOAuthClients),
    ]
    return () => {
      for (const off of offs) off()
      eventPoller.dispose()
      eventDelivery.dispose()
    }
  }, "bot-core: connector events")
  const signInRequests = {
    providers: connectionProviders,
    services: connectionServices,
    store: connectionStore,
    exists: subjectExists,
  }
  const completeSignIn = createSignInCompletion({
    store: connectionStore,
    senders: { start: (connectionId) => senderStore.start(connectionId, "connected") },
    exists: subjectExists,
    newConnectionId: () => `conn-${randomBytes(6).toString("hex")}`,
    now: Date.now,
  })
  const newAttemptId = () => `att-${randomBytes(6).toString("hex")}`
  const oauthSignIn = createOAuthSignIn({
    ...signInRequests,
    complete: completeSignIn,
    vault: connectionVault,
    tokens: connectionTokens,
    clients: oauthClients,
    client: (provider) => oauthClients.credentials(provider),
    fetch: oauthFetch,
    secret: () => randomBytes(32).toString("base64url"),
    challenge: (verifier) => createHash("sha256").update(verifier).digest("base64url"),
    newAttemptId,
    now: Date.now,
    later: (ms, work) => later(work, ms),
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  ctx.effect(() => () => oauthSignIn.dispose(), "bot-core: OAuth sign-in attempts")
  const managedSignIns = createManagedSignIns({
    ...signInRequests,
    complete: completeSignIn,
    newAttemptId,
    now: Date.now,
    later: (ms, work) => later(work, ms),
    deadline: (ms) => AbortSignal.timeout(ms),
    warn,
  })
  ctx.effect(() => () => managedSignIns.dispose(), "bot-core: managed sign-in attempts")
  const credentialSignIn = createCredentialSignIn({
    ...signInRequests,
    complete: completeSignIn,
    records: credentialRecordStore,
    fetch: credentialFetch,
    deadline: (ms) => AbortSignal.timeout(ms),
    warn,
  })
  const secretSignIn = createSecretSignIn({
    ...signInRequests,
    complete: completeSignIn,
    records: secretRecordStore,
  })
  const connectionForget = createConnectionForget({
    store: connectionStore,
    credentialRecords: credentialRecordStore,
    secretRecords: secretRecordStore,
    tokens: connectionTokens,
    vault: connectionVault,
    senders: { forget: (connectionId) => senderStore.forget(connectionId) },
  })
  new BotConnectionsRemoteService(
    ctx,
    createConnectionPanel({
      providers: connectionProviders,
      services: connectionServices,
      store: connectionStore,
      clients: oauthClients,
      oauth: oauthSignIn,
      managed: managedSignIns,
      providerReadiness: managedStatus,
      removals: connectionRemovals,
      credential: credentialSignIn,
      secret: secretSignIn,
      credentialRecords: credentialRecordStore,
      secretRecords: secretRecordStore,
      vault: connectionVault,
      tokens: connectionTokens,
      fetch: oauthFetch,
      deadline: (ms) => AbortSignal.timeout(ms),
      exists: (botId) => table.get(botId) !== undefined,
      senders: { forget: (connectionId) => senderStore.forget(connectionId) },
    }),
  )
  ctx.inject(["webServer"], (webCtx) => {
    const { webServer } = webCtx as unknown as WebServerServices
    webCtx.effect(
      () =>
        webServer.register({
          kind: "exact",
          path: CONNECTION_CALLBACK_PATH,
          async resource(request) {
            if (request.method !== "GET")
              return new Response(null, { status: 204, headers: CALLBACK_HEADERS })
            const outcome = await oauthSignIn.callback(new URL(request.url).searchParams)
            const page = outcome.ok
              ? callbackPage(
                  `${outcome.provider} account connected`,
                  `${connectionName(outcome.connection)} is connected to DeepSeek Harness. You can close this tab.`,
                )
              : callbackPage("Sign-in failed", outcome.reason)
            return new Response(page, {
              status: outcome.ok ? 200 : outcome.status,
              headers: CALLBACK_HEADERS,
            })
          },
        }),
      "bot-core: OAuth callback route",
    )
  })

  const schedulesDomain = await storage.open(() => services.storageDomain.open(SCHEDULES_DOMAIN))
  const scheduleStore = createScheduleStore({
    queue: storage.queue(),
    jobs: schedulesDomain.table("jobs"),
    runs: schedulesDomain.table("runs"),
    keepRuns: SCHEDULE_RUNS_KEPT,
  })
  const scheduleRunner = createScheduleRunner({
    store: scheduleStore,
    check: createCheckRunner({
      environmentOf(botId) {
        const subprocess = environmentOf(botId)?.subprocess
        const workspace = environments.current()?.workspace
        return subprocess === undefined || workspace === undefined
          ? undefined
          : { subprocess: subprocess as EnvironmentWriteSubprocess, workspace }
      },
      deadline: (ms) => AbortSignal.timeout(ms),
    }),
    async notify(botId, notice) {
      await outbox.enqueue(botId, "schedule", notice)
    },
    openSession: async (botId, title, model) =>
      (await sessions.create(botId, { title, model })).sessionId,
    async prompt(sessionId, prompt) {
      const resolved = await services.sessionController.resolveAgent(sessionId)
      if ("error" in resolved) throw resolved.error
      const agent = host.agents.get(sessionId)
      if (agent === undefined) throw new Error(`the session "${sessionId}" has no live Agent`)
      host.agents.withoutInitiator(() =>
        agent.followup(
          createUserMessage({
            content: [{ type: "text", text: prompt.text }],
            source: { kind: "bot-schedule", form: "notice", summary: prompt.summary },
          }),
        ),
      )
    },
    archive: (sessionId) =>
      services.workspaceRegistry.archiveSession(sessionId, { stopActivity: true }),
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    separateLimitMs: SEPARATE_RUN_LIMIT_MS,
    now: Date.now,
    newId: () => `run-${randomUUID().replaceAll("-", "").slice(0, 10)}`,
    warn,
  })
  const scheduler = createScheduler({
    store: scheduleStore,
    start(job, scheduledAt) {
      scheduleRunner.start(job, "schedule", scheduledAt).catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(`bot-core: the run of schedule job "${job.id}" failed: ${String(error)}`)
      })
    },
    now: Date.now,
    later: (ms, work) => later(work, ms),
    maxDelayMs: MAX_TIMER_MS,
    warn,
  })
  ctx.effect(() => () => scheduler.dispose(), "bot-core: schedules")
  events.on("session/event", (session: { id: string }, event: SessionEventLike) =>
    scheduleRunner.sessionEvent(session.id, event),
  )
  const scheduleCaller = (botId: string, token: string, agentId: string): ScheduleCaller => {
    if (realizer.registration(botId)?.revisionToken !== token) {
      return {
        kind: "refused",
        reason: "this preset revision of the bot is no longer the registered one; start a new turn",
      }
    }
    const agent = host.agents.get(agentId)
    if (agent === undefined || sessionBotOf(agent) !== botId) {
      return { kind: "refused", reason: "schedule runs only in a session of this bot" }
    }
    if (table.get(botId)?.mainSessionId === agentId) return { kind: "main", sessionId: agentId }
    const run = scheduleRunner.runOfSession(agentId)
    if (run?.botId === botId) return { kind: "run", sessionId: agentId, jobId: run.jobId }
    return {
      kind: "refused",
      reason:
        "schedule works only in the bot's Main session and in a scheduled run's own session (not in other sessions or subagents)",
    }
  }
  const scheduleTools = createScheduleTools({
    caller: scheduleCaller,
    store: scheduleStore,
    runner: scheduleRunner,
    changed() {
      scheduler.sync()
      skillPanel.jobsChanged()
    },
    botTimezone: (botId) => registry.timezoneOf(botId),
    delegates: (botId) => modelStore.get(botId).models.delegates,
    peerTurn: peerTurnOf,
    now: Date.now,
    newId: () => `job-${randomUUID().replaceAll("-", "").slice(0, 8)}`,
    warn,
  })

  const createCuratorAgent = async (botId: string, sessionId: string): Promise<CuratorCreation> => {
    const mainSessionId = table.get(botId)?.mainSessionId
    if (mainSessionId === undefined)
      return { kind: "unavailable", reason: "the bot has no Main session" }
    return realizer.run(botId, async (state): Promise<CuratorCreation> => {
      if (!state.ready) return { kind: "unavailable", reason: state.problem }
      const cwd = environments.current()?.workspace
      if (cwd === undefined)
        return { kind: "unavailable", reason: "no bot environment is registered" }
      const model = await botModels.sessionModel(botId, { role: "main" })
      const handle = await host.agents.create({
        sessionId,
        agentOptions: model.kind === "fixed" ? { ...model.selection } : profileDefaultOptions(),
        meta: { cwd, agentPreset: state.id, parentSession: mainSessionId, origin: "subagent" },
        async setup(agentCtx, created) {
          installModelSelection(agentCtx)
          if (model.kind === "fixed") created.model.select(model.selection)
          ;(agentCtx as unknown as ScopedTools).tools.guard(onlySkillManage(CURATION_REFUSAL))
          await host.agentPresets.mount(agentCtx, state.id)
        },
      })
      return {
        kind: "created",
        agent: {
          prompt(text: string, summary: string) {
            host.agents.withoutInitiator(() =>
              handle.agent.followup(
                createUserMessage({
                  content: [{ type: "text", text }],
                  source: { kind: "bot-skills", form: "notice", summary },
                }),
              ),
            )
          },
          dispose: () => handle.dispose(),
        },
      }
    })
  }
  const curationRunner = createCurationRunner({
    sessions: curatorSessions,
    newId: () => `session-${randomUUID()}`,
    create: createCuratorAgent,
    later: (ms, work) => later(work, ms),
    limitMs: SKILL_CURATION_LIMIT_MS,
  })
  const skillCuration = createSkillCuration({
    bots: botIds,
    store: skillStore,
    async sweep(botId) {
      const place = registeredSkillsPlace(botId)
      if (place === undefined) return "unavailable"
      await botSkills.sweep(
        botId,
        place,
        (skills) =>
          skillRetentions.due(
            botId,
            skills.map((skill) => skill.name),
            Date.now(),
          ),
        UNUSED_ARCHIVE_REASON,
        AbortSignal.any([AbortSignal.timeout(SKILL_SWEEP_LIMIT_MS), unload.signal]),
      )
      return "swept"
    },
    async skills(botId) {
      const place = registeredSkillsPlace(botId)
      if (place === undefined) return undefined
      const catalog = await botSkills.catalog(
        botId,
        place,
        AbortSignal.any([AbortSignal.timeout(SKILL_SWEEP_LIMIT_MS), unload.signal]),
      )
      return catalog.skills
    },
    mainOf: (botId) => table.get(botId)?.mainSessionId,
    idle(sessionId) {
      const agent = host.agents.get(sessionId)
      return (
        agent === undefined ||
        (agent.status === "idle" &&
          agent.inbox.nextTurn.length === 0 &&
          agent.inbox.nextStep.length === 0)
      )
    },
    curate: (botId) => curationRunner.run(botId),
    now: Date.now,
    later: (ms, work) => later(work, ms),
    maxDelayMs: MAX_TIMER_MS,
    warn,
  })
  ctx.effect(() => {
    const offs = [
      environmentServices.subscribe((botId) => skillCuration.sync(botId)),
      realizer.subscribe((botId) => skillCuration.sync(botId)),
      botSkills.subscribe((botId) => skillCuration.sync(botId)),
      skillStore.subscribe((botId) => skillCuration.sync(botId)),
      registry.subscribe(() => skillCuration.sync()),
    ]
    return () => {
      for (const off of offs) off()
      skillCuration.dispose()
    }
  }, "bot-core: skill curation")
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    curationRunner.sessionEvent(session.id, event)
    skillCuration.activity(session.id)
  })
  events.on("agent/status", ({ agent }: { agent: { id: string } }) =>
    skillCuration.activity(agent.id),
  )

  const teller = createManagedTeller({
    outbox,
    managed: (sessionId) => managed.get(sessionId),
  })
  const tellManagedLater = (
    session: BotManagedSession,
    event: SessionNoticeEvent,
    origin: PeerNoticeOrigin | undefined,
  ) => {
    teller.tell(session, event, origin).catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(
        `bot-core: could not store a notice of managed session "${session.sessionId}": ${String(error)}`,
      )
    })
  }
  const dshWorkspaces = (): DshWorkspace[] =>
    workspacePlaces().map(({ id, title, path }) => ({ workspaceId: id, title, path }))
  const workspaceOfSession = (sessionId: string) =>
    services.workspaceRegistry.list().find((workspace) => workspace.sessionIds.includes(sessionId))
      ?.id
  const readWorkspaceOptions = async () =>
    workspaceOptions({
      presets: await host.agentPresets.list(),
      defaultPreset: host.agentPresets.defaultId,
      permissions: permissionCatalog,
    })
  const grants = createWorkspaceGrants({
    store: createGrantStore({
      workspaceGrants: managedDomain.table("workspaces"),
      queue: storage.queue(),
    }),
    exists: (botId) => table.get(botId) !== undefined,
    workspaces: dshWorkspaces,
    options: readWorkspaceOptions,
    async modelProblem(choice) {
      try {
        await botModels.resolve(choice)
        return undefined
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    },
    ended: (grant, by) => managed.grantEnded(grant.botId, grant.workspaceId, by),
    now: Date.now,
  })
  const managed = createManagedSessions({
    store: managedStore,
    botOfSession: (sessionId) => registry.botOfSession(sessionId),
    workspaceOfSession,
    granted: (botId, workspaceId) => grants.get(botId, workspaceId) !== undefined,
    mainOf: (botId) => table.get(botId)?.mainSessionId,
    pastMain: (sessionId) => registry.pastMain(sessionId),
    isScheduleRun: (sessionId) =>
      scheduleStore.runOfSession(sessionId) !== undefined ||
      scheduleRunner.runOfSession(sessionId) !== undefined,
    archived: (sessionId) => services.workspaceRegistry.archivedSessionIds.includes(sessionId),
    ended: (session, by) => teller.tell(session, { kind: "released", by }),
    async withdrawNotices(sessionId) {
      await delivery.withdrawWhere((entry) => entry.managedSession === sessionId)
    },
    now: Date.now,
  })
  const managedFollow = createManagedFollow({
    managed: (sessionId) => managed.get(sessionId),
    turn: (sessionId) => turnParties.latest(sessionId),
    tell: tellManagedLater,
  })
  interactionOpened = (sessionId, interaction) => managedFollow.opened(sessionId, interaction)
  const workspaceManaged = (sessionId: string) => {
    const session = managed.get(sessionId)
    return session?.target.kind === "workspace" ? session : undefined
  }
  managedWorkspaceBot = (sessionId) => workspaceManaged(sessionId)?.botId
  mainAnsweredWorkspace = (sessionId) => {
    const session = workspaceManaged(sessionId)
    return session?.answerer === "main" ? session.botId : undefined
  }
  const managedWaits = createManagedWaits<LiveAgent>({
    managedOf(agent) {
      let root = agent
      for (let depth = 0; root.session.header.origin === "subagent"; depth += 1) {
        const parent = parentOf(root)
        if (parent === undefined || depth >= MAX_DELEGATION_DEPTH) return undefined
        root = parent
      }
      return workspaceManaged(root.id)
    },
    opened: (session, wait, agent) => managedFollow.waited(session.sessionId, agent.id, wait.kind),
    newId: () => randomUUID().replaceAll("-", "").slice(0, 10),
  })
  dshWaits = managedWaits
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    managedFollow.sessionEvent(session.id, event)
  })
  const workspaceChanges = new Set<() => void>()
  events.on("domain/changed", (change: { readonly domain: string }) => {
    if (change.domain !== "workspace") return
    for (const listener of [...workspaceChanges]) listener()
    grants.reconcile().catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(`bot-core: could not drop the grants of removed Workspaces: ${String(error)}`)
    })
  })
  const workspaceSessions = createWorkspaceSessions<LiveAgent["session"]>({
    async model(choice) {
      if (choice.kind === "profile-default") return { kind: "profile-default" }
      return { kind: "fixed", selection: await botModels.resolve(choice) }
    },
    async create(request) {
      const created = await services.sessionController.create(request)
      return { sessionId: created.sessionId, agentPreset: created.agentPreset }
    },
    session(sessionId) {
      const agent = host.agents.get(sessionId)
      if (agent === undefined) throw new Error(`the session "${sessionId}" has no live Agent`)
      return agent.session
    },
    permit: (session, grant) => permissions.apply(session, grant.permission),
    select(sessionId, model) {
      host.agents.get(sessionId)?.model.select(model.selection)
    },
    async rename(sessionId, title) {
      await services.sessionController.rename({ sessionId, title })
    },
    discard: (sessionId) =>
      services.workspaceRegistry.archiveSession(sessionId, { stopActivity: true }),
    warn,
  })
  events.on("workspace/session-archived", (request: { sessionId: string }) => {
    managed.archived(request.sessionId).catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(`bot-core: could not end the management of "${request.sessionId}": ${String(error)}`)
    })
  })
  events.on("workspace/session-unarchiving", (request: { sessionId: string }) => {
    managed.unarchived(request.sessionId).catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(
        `bot-core: could not mark managed session "${request.sessionId}" as unarchived: ${String(error)}`,
      )
    })
  })
  let imageLimits: () => ImageLimits | undefined = () => undefined
  ctx.inject(["attachments"], (attachmentsCtx) => {
    const service = (attachmentsCtx as unknown as AttachmentServices).attachments
    attachmentsCtx.effect(() => {
      imageLimits = () => service.imageLimits
      return () => {
        imageLimits = () => undefined
      }
    }, "bot-core: image limits")
  })

  let operatorQuery: SessionQueryServices["sessionQuery"] | undefined
  ctx.inject(["sessionQuery"], (queryCtx) => {
    const query = (queryCtx as unknown as SessionQueryServices).sessionQuery
    queryCtx.effect(() => {
      operatorQuery = query
      return () => {
        operatorQuery = undefined
      }
    }, "bot-core: reads of managed sessions")
  })
  const requireQuery = () => {
    if (operatorQuery === undefined) throw new Error("DSH's session history is not available")
    return operatorQuery
  }
  const requireAttachmentStore = () => {
    if (imageReads === undefined) throw new Error("DSH's attachment store is not available")
    return imageReads
  }
  let hostFs: EnvironmentFileSystem | undefined
  ctx.inject(["fs"], (fsCtx) => {
    const { fs } = fsCtx as unknown as { fs: EnvironmentFileSystem }
    fsCtx.effect(() => {
      hostFs = fs
      return () => {
        hostFs = undefined
      }
    }, "bot-core: presented files of Workspace sessions")
  })
  const knownDescendants = createKnownDescendants()
  const approvedTurns = createApprovedTurns()
  events.on("session/event", (session: { id: string }, event: SessionEventLike) => {
    if (turnBoundaryOf(event) !== undefined) approvedTurns.ended(session.id)
  })
  events.on("agent/status", ({ agent, status }: { agent: { id: string }; status: string }) => {
    if (status === "idle") approvedTurns.ended(agent.id)
  })
  events.on("agent/disposed", ({ agent }: { agent: { id: string } }) =>
    approvedTurns.ended(agent.id),
  )
  ctx.effect(
    () => approvedTurns.subscribe(() => services.remoteAccess.invalidate()),
    "bot-core: access of bots' Peers follows the owner's approvals",
  )
  const workspaceGate = createWorkspaceGate({
    turn: (mainSessionId) => turnParties.current(mainSessionId),
    approvals: createOwnerApprovals({
      board: interactions,
      channelName: (channelId) => channelCatalog.get(channelId)?.name,
      kind: {
        subject: WORKSPACE_APPROVAL_SUBJECT,
        allowLabel: WORKSPACE_ALLOW_ONCE,
        ownerOnly: WORKSPACE_OWNER_ONLY,
        allowTurn: true,
      },
    }),
    approved: approvedTurns,
    botName: listedBotName,
    workspaceTitle: (botId, workspaceId) =>
      grants.granted(botId).find(({ workspace }) => workspace.workspaceId === workspaceId)
        ?.workspace.title,
  })
  const botPeers = createBotPeers({
    create: (principal) => services.connection.createPeer({ principal, interactions: "none" }),
    warn,
  })
  ctx.effect(
    () =>
      services.remoteAccess.registerPolicy(
        "dsh-bot",
        createBotAccessPolicy({
          managed: (botId) => managed.list(botId),
          descendants: (rootId) => knownDescendants.of(rootId),
          approved: (botId) => approvedTurns.approved(botId),
        }),
      ),
    "bot-core: access of bots' Peers",
  )
  ctx.effect(
    () =>
      managed.subscribe(() => {
        knownDescendants.keep(new Set(managed.list().map((session) => session.sessionId)))
        services.remoteAccess.invalidate()
      }),
    "bot-core: access of bots' Peers follows the managed sessions",
  )
  const operatorReads = new AbortController()
  ctx.effect(() => () => operatorReads.abort(), "bot-core: reads of files sent to sessions")
  const operatorAttachments = createAttachmentReader({
    environmentOf(botId) {
      const environment = environmentOf(botId)
      const workspace = environments.current()?.workspace
      return environment === undefined || workspace === undefined
        ? undefined
        : { fs: environment.fs as EnvironmentFileSystem, workspace }
    },
    imageLimits: () => imageLimits(),
    limits: config.channels.attachments,
    signal: () => AbortSignal.any([operatorReads.signal, AbortSignal.timeout(OPERATOR_READ_MS)]),
  })
  const uploadAttachment = (sessionId: string, attachment: OperatorAttachment) =>
    host.agents.withoutInitiator(async () => {
      const data = singleChunk(attachment.data)
      const uploaded =
        attachment.kind === "image"
          ? await services.fileUploads.uploadImageStream({
              sessionId,
              data,
              mediaType: attachment.mediaType,
              name: attachment.name,
            })
          : await services.fileUploads.uploadStream({ sessionId, data, name: attachment.name })
      return uploaded.receiptId
    })
  const sessionOps = createSessionOps({
    peerOf: (botId, via) => botPeers.peerOf(botId, via),
    invoke: (request) => host.agents.withoutInitiator(() => services.typertGateway.invoke(request)),
    upload: uploadAttachment,
    relays: managed,
    timeZone: (botId) => registry.timezoneOf(botId),
    encodeBase64: (data) =>
      Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64"),
    newRequestId: () => randomUUID(),
  })
  const sessionSources = createSessionSources({
    async messages(sessionId) {
      const live = host.agents.get(sessionId)
      if (live !== undefined) return live.session.deriveMessages()
      const observation = await requireQuery().observeSession(sessionId, {
        signal: AbortSignal.any([operatorReads.signal, AbortSignal.timeout(OPERATOR_READ_MS)]),
        projectionMode: "none",
      })
      try {
        return sessionMessages(observation.events as unknown as readonly SessionEvent[])
      } finally {
        observation[Symbol.dispose]()
      }
    },
    async log(sessionId) {
      const observation = await requireQuery().observeSession(sessionId, {
        signal: AbortSignal.any([operatorReads.signal, AbortSignal.timeout(OPERATOR_READ_MS)]),
        projectionMode: "none",
      })
      try {
        return {
          inheritedEventCount: observation.inheritedEventCount,
          events: [...observation.events],
        }
      } finally {
        observation[Symbol.dispose]()
      }
    },
    async projections(sessionId) {
      const observation = await requireQuery().observeSession(sessionId, {
        signal: AbortSignal.any([operatorReads.signal, AbortSignal.timeout(OPERATOR_READ_MS)]),
        projectionMode: "all",
      })
      try {
        if (observation.projections === undefined) {
          throw new Error("DSH's session projections are not available")
        }
        return observation.projections.values
      } finally {
        observation[Symbol.dispose]()
      }
    },
    async pressure(sessionId) {
      if (tokenMeter === undefined) return undefined
      const observation = await requireQuery().observeSession(sessionId, {
        signal: AbortSignal.any([operatorReads.signal, AbortSignal.timeout(OPERATOR_READ_MS)]),
        projectionMode: "all",
      })
      try {
        const values = observation.projections?.values as
          | { readonly contextPressure?: ObservedPressure }
          | undefined
        return values?.contextPressure
      } finally {
        observation[Symbol.dispose]()
      }
    },
    found(rootId, sessionIds) {
      if (knownDescendants.remember(rootId, sessionIds)) services.remoteAccess.invalidate()
    },
    now: Date.now,
    running: (sessionId) => host.agents.get(sessionId)?.status === "running",
  })
  const sessionFetch = createSessionFetch({
    readImage: async (ref, signal) =>
      (await requireAttachmentStore().readImage(ref as unknown as MainImageRef, signal)).data,
    readFile: (ref, signal) => requireAttachmentStore().readFileStream(ref, signal),
    fsOf: (place) =>
      place.kind === "host"
        ? hostFs
        : (environmentOf(place.botId)?.fs as EnvironmentFileSystem | undefined),
    inboxOf(botId) {
      const subprocess = environmentOf(botId)?.subprocess
      const workspace = environments.current()?.workspace
      if (subprocess === undefined || workspace === undefined) return undefined
      const uploader = createShellInboxUploader(
        subprocess as EnvironmentWriteSubprocess,
        workspace,
        randomUUID,
      )
      return { root: `${workspace}/${INBOX_DIRECTORY}`, upload: uploader.upload }
    },
    maxBytes: config.sessions.fetch.maxBytes,
    chunkBytes: SESSION_FETCH_CHUNK_BYTES,
    stallMs: SESSION_FETCH_STALL_MS,
    later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
    sha256() {
      const hash = createHash("sha256")
      return {
        update: (chunk) => {
          hash.update(chunk)
        },
        digest: () => hash.digest("hex"),
      }
    },
    signal: () => operatorReads.signal,
  })
  const managedTools = createManagedTools({
    refusal: mainSessionRefusal("this tool", SESSION_TOOL_SESSIONS),
    sessions: managed,
    models(botId) {
      const { main, delegates } = modelStore.get(botId).models
      return { main, delegates }
    },
    create: async (botId, title, model) =>
      (await sessions.create(botId, { title, model }, { startedBy: "main" })).sessionId,
    createInWorkspace: (grant, options) => workspaceSessions.create(grant, options),
    workspaces: (botId) => grants.granted(botId),
    workspace: workspaceGate,
    route(mainSessionId) {
      const origin = peerOriginOfAgent(mainSessionId)
      return origin === undefined
        ? { via: "main" }
        : { via: "peer", peerMessages: origin.peerMessages }
    },
    attachments: (botId, paths) => operatorAttachments.read(botId, paths),
    operator: sessionOps,
    forks: mainForks,
    commands: SESSION_COMMANDS,
    sources: sessionSources,
    fetch: (request) => sessionFetch.fetch(request),
    now: Date.now,
    activity: (sessionId) => host.agents.get(sessionId)?.status ?? "idle",
    interactions: (sessionId) => interactions.openIn(sessionId),
    waits: (sessionId) => managedWaits.openIn(sessionId),
    answer: (sessionId, interactionId, answer) =>
      interactions.answer({ kind: "session", sessionId }, interactionId, answer, { via: "main" }),
    stop(sessionId) {
      services.sessionController.cancel({ sessionId })
    },
    follow: managedFollow,
  })
  new BotManagedSessionsRemoteService(
    ctx,
    createManagedPanel({
      sessions: managed,
      listed: (botId) => registry.get(botId) !== undefined,
    }),
    (listener) => managed.subscribe(listener),
  )
  new BotWorkspacesRemoteService(
    ctx,
    createWorkspacesPanel({
      grants,
      options: readWorkspaceOptions,
      listed: (botId) => registry.get(botId) !== undefined,
    }),
    (listener) => {
      workspaceChanges.add(listener)
      const off = grants.subscribe(listener)
      return () => {
        workspaceChanges.delete(listener)
        off()
      }
    },
  )

  events.on("session/event", (_session: { id: string }, event: { type: string; data: unknown }) => {
    if (event.type !== "user/message") return
    const { id } = event.data as { readonly id?: unknown }
    if (typeof id === "string") delivery.recorded(id)
  })
  events.on("agent/status", ({ agent, status }: { agent: { id: string }; status: string }) => {
    if (status === "idle") delivery.idle(agent.id)
  })
  new BotGroupsRemoteService(ctx, createPeerPanel({ groups: peerGroups }))
  const heartbeatsDomain = await storage.open(() => services.storageDomain.open(HEARTBEATS_DOMAIN))
  const heartbeatStore = createHeartbeatStore({
    queue: storage.queue(),
    heartbeatSettings: heartbeatsDomain.table("settings"),
  })
  const mainIdle = (botId: string) => {
    const sessionId = table.get(botId)?.mainSessionId
    if (sessionId === undefined) return false
    const agent = host.agents.get(sessionId)
    return (
      (agent === undefined ||
        (agent.status === "idle" &&
          agent.inbox.nextTurn.length === 0 &&
          agent.inbox.nextStep.length === 0)) &&
      interactions.mainOf(botId).length === 0 &&
      outbox.pending(botId).length === 0 &&
      mains.maintenance(botId) === "idle"
    )
  }
  const waitingEvents = (botId: string): HeartbeatWaiting[] =>
    connectorCatalog
      .list()
      .filter(
        (connector) =>
          connector.events !== undefined &&
          connectorSettings.delivery(botId, connector.id) === "queue",
      )
      .flatMap((connector) => {
        const counts = new Map<string, number>()
        for (const event of shownEvents.unread(botId, connector.id)) {
          counts.set(event.connectionId, (counts.get(event.connectionId) ?? 0) + 1)
        }
        return [...counts].map(([connectionId, count]) => ({
          connector: { id: connector.id, name: connector.name },
          account: accountName(connectionId),
          count,
        }))
      })
  const readHeartbeat = async (botId: string): Promise<HeartbeatFileRead> => {
    const fs = environmentOf(botId)?.fs
    const workspace = environments.current()?.workspace
    if (fs === undefined || workspace === undefined) {
      return { kind: "unavailable", reason: "the bot's environment is not available" }
    }
    try {
      return await readHeartbeatFile(
        fs as EnvironmentFileSystem,
        workspace,
        AbortSignal.any([AbortSignal.timeout(HEARTBEAT_READ_LIMIT_MS), unload.signal]),
      )
    } catch (error) {
      return { kind: "unavailable", reason: `could not read ${HEARTBEAT_FILE}: ${String(error)}` }
    }
  }
  const heartbeats = createHeartbeats({
    bots: botIds,
    settings: (botId) => heartbeatStore.get(botId),
    timezone: (botId) => registry.timezoneOf(botId),
    idle: mainIdle,
    waiting: waitingEvents,
    read: readHeartbeat,
    async enqueue(botId, notice) {
      await outbox.enqueue(botId, "heartbeat", notice)
    },
    now: Date.now,
    later: (ms, work) => later(work, ms),
    maxDelayMs: MAX_TIMER_MS,
    warn,
  })
  const heartbeatPanel = createHeartbeatPanel({
    store: heartbeatStore,
    heartbeats,
    exists: (botId) => table.get(botId) !== undefined,
  })
  new BotHeartbeatRemoteService(ctx, heartbeatPanel, (listener) => {
    const offs = [heartbeatStore.subscribe(listener), heartbeats.subscribe(listener)]
    return () => {
      for (const off of offs) off()
    }
  })
  ctx.effect(() => {
    const offs = [
      heartbeatStore.subscribe((botId) => heartbeats.sync(botId)),
      registry.subscribe(() => heartbeats.sync()),
      interactions.subscribe(() => heartbeats.nudgeAll()),
      mains.subscribe((botId) => heartbeats.nudge(botId)),
      environmentServices.subscribe((botId: string) => heartbeats.nudge(botId)),
      realizer.subscribe((botId: string) => heartbeats.nudge(botId)),
      environments.subscribe((botId: string) => heartbeats.nudge(botId)),
    ]
    return () => {
      for (const off of offs) off()
      heartbeats.dispose()
    }
  }, "bot-core: heartbeats")
  events.on("agent/status", ({ agent, status }: { agent: { id: string }; status: string }) => {
    if (status !== "idle") return
    const bot = registry.botOfMain(agent.id)
    if (bot !== undefined) heartbeats.nudge(bot.id)
  })
  const forgetDeleted = () => {
    const exists = (botId: string) => table.get(botId) !== undefined
    void Promise.allSettled([
      peerGroups.forgetBots(exists),
      broker.prune(exists),
      connectorPermissions.purge(subjectExists),
      connectorSettings.purge(subjectExists),
      specStore.purge(exists),
      connectionStore.purgeGrants(subjectExists),
      vaultStore.purgeBots(exists),
      outbox.purge(exists),
      answeredQuestions.purge(exists),
      scheduleStore.purge(exists),
      mainStore.purge(exists),
      modelStore.purge(exists),
      skillStore.purge(exists),
      managed.purge(exists),
      botPeers.forget(exists),
      grants.purge(exists),
      heartbeatStore.purge(exists),
    ]).then((results) => {
      for (const error of unexpectedFailures(results)) {
        warn(
          `bot-core: could not forget the connector and schedule data of deleted bots: ${String(error)}`,
        )
      }
    })
  }
  ctx.effect(() => registry.subscribe(forgetDeleted), "bot-core: connector data of bots")
  await broker.recover()
  await scheduleRunner.recover()
  forgetDeleted()
  await grants.reconcile()
  readiness.sync()
  delivery.start()
  void registered.then(() => mains.pokeAll())
  scheduler.sync()
  heartbeats.sync()
  skillCuration.sync()
  void pruneEvents()
  pruneEventsLater()
  eventDelivery.start()
  eventPoller.sync()
  const connectorCaller = (botId: string, token: string, agentId: string): ConnectorCaller =>
    sessionCaller(botId, token, agentId, "a connector tool")
  const connectorPanel = createConnectorPanel({
    catalog: connectorCatalog,
    settings: connectorSettings,
    readiness,
    permissions: connectorPermissions,
    accounts: connectorAccounts,
    waiting: (botId, connectorId) => shownEvents.unread(botId, connectorId).length,
    subscribeAccounts(listener) {
      const offs = [
        connectionStore.subscribe(listener),
        eventStore.subscribe(() => listener()),
        senderStore.subscribe(listener),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
    statuses,
    exists: (botId) => table.get(botId) !== undefined,
    spec: (botId) => specStore.get(botId),
    subscribeSpecs: (listener) => specStore.subscribe(listener),
  })
  const connectorSurface = createConnectorToolSurface({
    catalog: connectorCatalog,
    permissions: connectorPermissions,
    settings: connectorSettings,
    ledger,
    usableAccounts: (botId, connector) =>
      connectorAccounts.usable(botSubject(botId), connector).map((record) => record.id),
    subscribeAccounts(listener) {
      const offs = [connectionStore.subscribe(listener), managedStatus.subscribeReadiness(listener)]
      return () => {
        for (const off of offs) off()
      }
    },
  })
  ctx.effect(() => () => connectorSurface.dispose(), "bot-core: connector tool surface")
  const connectors = createConnectorsBackend({
    catalog: connectorCatalog,
    permissions: connectorPermissions,
    settings: connectorSettings,
    readiness,
    statuses,
    ledger,
    broker,
    surface: connectorSurface,
    panel: connectorPanel,
    own: createConnectorOwnTools({
      catalog: connectorCatalog,
      accounts: connectorAccounts,
      store: shownEvents,
      account: accountName,
      newNonce: () => randomBytes(8).toString("hex"),
    }),
    exists: (botId) => table.get(botId) !== undefined,
    caller: connectorCaller,
  })
  new BotConnectorsRemoteService(ctx, connectorPanel)
  const environmentPanel = createEnvironmentPanel({
    store: specStore,
    environment: environments,
    needs: connectorNeeds,
    listed: (botId) => registry.get(botId) !== undefined,
  })
  new BotEnvironmentHostRemoteService(
    ctx,
    createEnvironmentHostPanel({
      environment: environments,
      pluginVersion: manifest.version,
      botName: (botId) => registry.get(botId)?.name,
      onBots: (listener) => registry.subscribe(() => listener()),
      async investigate(brief) {
        const { sessionId } = await services.sessionController.create({ cwd: brief.cwd })
        await services.sessionController.rename({ sessionId, title: brief.title })
        await services.sessionController.prompt(
          {
            requestId: randomUUID(),
            sessionId,
            mode: "queue",
            content: [{ type: "text", text: brief.message }],
          },
          new AbortController().signal,
        )
        return { sessionId }
      },
    }),
  )
  new BotEnvironmentRemoteService(ctx, environmentPanel, (listener) => {
    const offs = [
      specStore.subscribe(() => listener()),
      environments.subscribe(() => listener()),
      environments.onActivity(() => listener()),
      connectorSettings.subscribe(() => listener()),
      connectorCatalog.subscribe(() => listener()),
      environmentPanel.subscribe(listener),
    ]
    return () => {
      for (const off of offs) off()
    }
  })
  const connectorApprovals = createConnectorApprovals({
    ledger,
    broker,
    catalog: connectorCatalog,
    exists: (botId) => table.get(botId) !== undefined,
    now: Date.now,
  })
  new BotConnectorActionsRemoteService(ctx, connectorApprovals)
  const senderAnswers = createSenderAnswers({
    policies: senderPolicies,
    store: senderStore,
    bots: botIds,
    sees: (botId, record) =>
      connectionStore.isAssigned(botSubject(botId), record.connectionId) &&
      connectorSettings.enabled(botSubject(botId), record.connectorId),
  })
  new BotSendersRemoteService(
    ctx,
    {
      panel: createSenderPanel({
        policies: senderPolicies,
        connections: connectionStore,
        catalog: connectorCatalog,
        account: accountName,
        connection: connectionOf,
        deadline: (ms) => AbortSignal.timeout(ms),
      }),
      answers: senderAnswers,
    },
    (listener) => {
      const offs = [
        senderStore.subscribe(listener),
        connectionStore.subscribe(listener),
        connectorSettings.subscribe(() => listener()),
      ]
      return () => {
        for (const off of offs) off()
      }
    },
  )
  ctx.effect(
    () =>
      senderAnswers.subscribe((inquiry, bots) => {
        for (const botId of bots) outlets.publish(botId, { kind: "sender-inquiry", inquiry })
      }),
    "bot-core: sender inquiries in channels",
  )
  const sweepSenders = (): void => {
    senderPolicies.sweep().catch((error: unknown) => {
      if (storageClosed(error)) return
      warn(`bot-core: could not expire sender inquiries: ${String(error)}`)
    })
  }
  const sweepSendersLater = (): void => {
    later(() => {
      sweepSenders()
      sweepSendersLater()
    }, SENDER_SWEEP_EVERY_MS)
  }
  sweepSenders()
  sweepSendersLater()
  new BotConnectorStreamsRemoteService(ctx, connectorStreams)
  ctx.effect(
    () =>
      connectorApprovals.subscribe((action) =>
        outlets.publish(action.botId, { kind: "connector-action", action }),
      ),
    "bot-core: connector actions in channels",
  )

  const settingsCatalog = createSettingsCatalog()
  settingsCatalog.include(100, () => [
    createGeneralArea({
      bot: (botId) => registry.get(botId),
      update: (botId, input) => registry.update(botId, input),
    }),
    createModelsArea({
      view: (botId) => botModels.view(botId),
      configure: (botId, change) => botModels.configure(botId, change),
      catalog: () => modelCatalog.read(),
    }),
    createToolsArea({
      toolExecution: (botId) => registry.toolExecutionOf(botId),
      configure: (botId, toolExecution) => presetConfigurator.configure(botId, { toolExecution }),
    }),
  ])
  settingsCatalog.include(
    300,
    connectorAreas({ connectors: () => connectorCatalog.list(), panel: connectorPanel }),
  )
  settingsCatalog.include(400, () => [
    createSkillsArea({
      view: (botId) => skillPanel.view(botId),
      setReview: (botId, enabled) => skillPanel.setReview(botId, enabled),
      setCurator: (botId, enabled) => skillPanel.setCurator(botId, enabled),
    }),
    createLoginsArea({ logins: (botId) => vaultStore.grants(botId) }),
    createEnvironmentArea({ spec: (botId) => specStore.get(botId) }),
    createWorkspacesArea({
      workspaces: (botId) => grants.granted(botId).map(({ workspace }) => workspace.title),
    }),
    createMainsArea({ effective: (botId) => mainPanel.view(botId).effective }),
    createHeartbeatArea({
      view: (botId) => heartbeatPanel.view(botId),
      configure: (botId, settings) => heartbeatPanel.configure(botId, settings),
    }),
    createWebArea({ status: () => webState.status() }),
  ])
  const settingsDomain = await storage.open(() => services.storageDomain.open(SETTINGS_DOMAIN))
  const settingChanges = createSettingChangeStore({
    queue: storage.queue(),
    settingChanges: settingsDomain.table("changes"),
    kept: SETTING_CHANGES_KEPT,
  })
  const forgetSettingChanges = () =>
    settingChanges
      .forget((botId) => table.get(botId) !== undefined)
      .catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(`bot-core: could not forget the setting changes of deleted bots: ${String(error)}`)
      })
  ctx.effect(
    () => registry.subscribe(() => void forgetSettingChanges()),
    "bot-core: setting changes of bots",
  )
  void forgetSettingChanges()
  const settingsTurns: SettingsTurns = {
    of: (sessionId) => settingsTurnOf(turnParties.current(sessionId)),
  }
  const settingsTool = createSettingsTool({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    session(botId, agentId) {
      const agent = host.agents.get(agentId)
      if (agent === undefined || sessionBotOf(agent) !== botId) return undefined
      return { sessionId: agentId, kind: sessionKindOf(sessionKinds, botId, agent) }
    },
    language: (botId) => registry.get(botId)?.language,
    catalog: settingsCatalog,
    turns: settingsTurns,
    approvals: createSettingsApprovals({
      board: interactions,
      channelName: (channelId) => channelCatalog.get(channelId)?.name,
    }),
    store: settingChanges,
    historyPlace: placeIn(BOT_SETTINGS_PLACE, SETTING_CHANGES_LABEL),
    deadline: () => AbortSignal.timeout(SETTINGS_READ_MS),
    newId: () => uuidv7(Date.now(), randomBytes(10)),
    now: Date.now,
  })
  const settingsPanel = createSettingsPanel({
    lock: storage.lock(),
    store: settingChanges,
    catalog: settingsCatalog,
    exists: (botId) => table.get(botId) !== undefined,
    deadline: () => AbortSignal.timeout(SETTINGS_READ_MS),
    now: Date.now,
    warn,
  })
  new BotSettingsRemoteService(ctx, settingsPanel)

  const feedbackDomain = await storage.open(() => services.storageDomain.open(FEEDBACK_DOMAIN))
  const feedbackStore = createFeedbackStore({
    queue: storage.queue(),
    feedbackReports: feedbackDomain.table("reports"),
    feedbackSettings: feedbackDomain.table("settings"),
    feedbackFeature: feedbackDomain.table("feature"),
    feedbackWorkspaces: feedbackDomain.table("workspaces"),
  })
  const forgetFeedbackSettings = () =>
    feedbackStore
      .forgetSettings((botId) => table.get(botId) !== undefined)
      .catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(`bot-core: could not forget the feedback settings of deleted bots: ${String(error)}`)
      })
  ctx.effect(
    () => registry.subscribe(() => void forgetFeedbackSettings()),
    "bot-core: feedback settings of bots",
  )
  void forgetFeedbackSettings()
  const forgetFeedbackWorkspaces = () =>
    feedbackStore
      .forgetWorkspaces((workspaceId) =>
        services.workspaceRegistry.list().some((workspace) => workspace.id === workspaceId),
      )
      .catch((error: unknown) => {
        if (storageClosed(error)) return
        warn(
          `bot-core: could not forget the feedback settings of removed Workspaces: ${String(error)}`,
        )
      })
  const feedbackBots = () => registry.list().map((bot) => ({ id: bot.id, name: bot.name }))
  const onFeedbackWorkspaces = (listener: () => void) => {
    workspaceChanges.add(listener)
    return () => {
      workspaceChanges.delete(listener)
    }
  }
  ctx.effect(
    () => onFeedbackWorkspaces(() => void forgetFeedbackWorkspaces()),
    "bot-core: feedback settings of Workspaces",
  )
  void forgetFeedbackWorkspaces()
  const feedbackTool = createFeedbackTool({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    kind(botId, agentId) {
      const agent = host.agents.get(agentId)
      if (agent === undefined || sessionBotOf(agent) !== botId) return undefined
      return sessionKindOf(sessionKinds, botId, agent)
    },
    route: (agentId) => host.agents.get(agentId)?.session.requestHeader()?.config,
    botName: (botId) => table.get(botId)?.name,
    connector: (connectorId) => connectorCatalog.get(connectorId) !== undefined,
    store: feedbackStore,
    version: manifest.version,
    dshVersion: dshManifest.version,
    newId: () => `fb-${randomUUID().replaceAll("-", "").slice(0, 12)}`,
    now: Date.now,
  })
  new BotFeedbackRemoteService(
    ctx,
    createFeedbackPanel({
      store: feedbackStore,
      bots: feedbackBots,
      onBots: (listener) => registry.subscribe(listener),
      workspaces: workspacePlaces,
      onWorkspaces: onFeedbackWorkspaces,
      now: Date.now,
    }),
  )
  const sessionLink = (sessionId: string): SessionLink | undefined => {
    const header = host.agents.get(sessionId)?.session.header
    if (header === undefined) return undefined
    return header.origin === "subagent"
      ? { kind: "subagent", parent: header.parentSession }
      : { kind: "root" }
  }
  const feedbackDesk = createFeedbackDesk({
    store: feedbackStore,
    session: sessionLink,
    workspaceOf: workspaceOfSession,
    bots: feedbackBots,
    maxDepth: MAX_DELEGATION_DEPTH,
    now: Date.now,
  })
  const onWorkspaces = (listener: () => void) => {
    workspaceChanges.add(listener)
    return () => {
      workspaceChanges.delete(listener)
    }
  }
  ctx.effect(() => {
    const changes = (listener: () => void) => {
      const offStore = feedbackStore.subscribe(listener)
      const offWorkspaces = onWorkspaces(listener)
      return () => {
        offWorkspaces()
        offStore()
      }
    }
    const mounted = agentTools(ctx, changes, () => true)
    const off = registerFeedbackDesk(mounted.tools, feedbackDesk)
    return () => {
      off()
      mounted.dispose()
    }
  }, "bot-core: bot_feedback tool")
  const forgetConnectorWorkspaces = () => {
    void Promise.allSettled([
      connectorSettings.purge(subjectExists),
      connectorPermissions.purge(subjectExists),
      connectionStore.purgeGrants(subjectExists),
    ]).then((results) => {
      for (const error of unexpectedFailures(results)) {
        warn(`bot-core: could not forget the connectors of removed Workspaces: ${String(error)}`)
      }
    })
  }
  ctx.effect(
    () => onWorkspaces(forgetConnectorWorkspaces),
    "bot-core: connector settings of Workspaces",
  )
  forgetConnectorWorkspaces()
  const writeWatchers = new Set<() => void>()
  const writesChanged = () => {
    for (const listener of writeWatchers) listener()
  }
  let dshSandbox: SandboxProvider | undefined
  ctx.inject(["sandbox"], (sandboxCtx) => {
    const { sandbox } = sandboxCtx
    sandboxCtx.effect(() => {
      dshSandbox = sandbox
      writesChanged()
      return () => {
        dshSandbox = undefined
        writesChanged()
      }
    }, "bot-core: the file sandbox of Workspace connector writes")
  })
  let dshProcesses: SubprocessRuntime | undefined
  let dshShell: WorkspaceShell | undefined
  ctx.inject(["subprocess"], (processCtx) => {
    const { subprocess } = processCtx
    processCtx.effect(() => {
      dshProcesses = subprocess
      writesChanged()
      let live = true
      void subprocess.terminalEnvironment().then(
        (environment) => {
          if (!live) return
          dshShell = environment.platform
          writesChanged()
        },
        (error) => {
          if (live) {
            warn(`bot-core: could not read the shell of the subprocess service: ${String(error)}`)
          }
        },
      )
      return () => {
        live = false
        dshProcesses = undefined
        dshShell = undefined
        writesChanged()
      }
    }, "bot-core: the processes of Workspace connector writes")
  })
  const workspaceWrites = createWorkspaceWriting({
    sandbox: () => dshSandbox,
    processes: () => dshProcesses,
    shell: () => dshShell,
    policy(sessionId) {
      const agent = host.agents.get(sessionId)
      if (agent === undefined) throw new Error(`the session "${sessionId}" is not running`)
      return services.sandboxPolicy.resolve({ session: agent.session })
    },
    deadline: (ms) => AbortSignal.timeout(ms),
  })
  const workspaceConnectorSurface = createWorkspaceConnectorSurface({
    catalog: connectorCatalog,
    settings: connectorSettings,
    permissions: connectorPermissions,
    usableAccounts: (subject, connector) =>
      connectorAccounts.usable(subject, connector).map((record) => record.id),
    workspaces: () => services.workspaceRegistry.list().map((workspace) => workspace.id),
    canWriteFiles: () => workspaceWrites.available(),
    subscribeWrites(listener) {
      writeWatchers.add(listener)
      return () => {
        writeWatchers.delete(listener)
      }
    },
    subscribeAccounts: (listener) => connectionStore.subscribe(listener),
  })
  const workspaceConnectorAsk = createWorkspaceAsk({
    approvals: createWorkspaceApprovals(services.approval),
    runs: connectorRuns,
    newId: () => randomUUID(),
    now: Date.now,
    log: (message) => ctx.logger.info(message),
  })
  const workspaceConnectorRunner = createWorkspaceConnectorRunner({
    session: sessionLink,
    workspaceOf: workspaceOfSession,
    maxDepth: MAX_DELEGATION_DEPTH,
    surface: workspaceConnectorSurface,
    catalog: connectorCatalog,
    permissions: connectorPermissions,
    accounts: connectorAccounts,
    runs: connectorRuns,
    exclusive: createExclusiveRuns(),
    ask: workspaceConnectorAsk,
  })
  ctx.effect(() => {
    const mounted = agentTools(ctx, undefined, () => true)
    const off = registerWorkspaceConnectorTools(
      mounted.tools,
      workspaceConnectorSurface,
      workspaceConnectorRunner,
    )
    return () => {
      off()
      mounted.dispose()
    }
  }, "bot-core: connector tools of Workspaces")
  new WorkspaceConnectorsRemoteService(
    ctx,
    createWorkspaceConnectorPanel({
      surface: workspaceConnectorSurface,
      catalog: connectorCatalog,
      settings: connectorSettings,
      permissions: connectorPermissions,
      accounts: connectorAccounts,
      store: connectionStore,
      workspaces: workspacePlaces,
      onWorkspaces,
    }),
  )

  const describePrompt = createPromptFacts<LiveAgent>({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    agent: (agentId) => host.agents.get(agentId),
    botOf: sessionBotOf,
    kind: sessionKinds,
    management(botId, sessionId) {
      const session = managed.get(sessionId)
      return session?.botId === botId ? { answerer: session.answerer } : undefined
    },
    botName: (botId) => table.get(botId)?.name,
    language: (botId) => table.get(botId)?.language,
    channels: () =>
      channelCatalog.list().map((channel) => ({
        name: channel.name,
        ...(channel.formatHint === undefined ? {} : { formatHint: channel.formatHint }),
      })),
    channelStatus: (botId) => channelStatus(botId),
    connectors: (botId) => connectors.states(botId),
    web: () => webState.status(),
    logins: (botId) => vaultStore.grants(botId).length > 0,
    feedback: (botId) => feedbackActive(feedbackStore, botId),
    toolOffers: (botId) => [
      ...SESSION_TOOL_OFFERS,
      ...PEER_TOOL_OFFERS,
      ...SCHEDULE_TOOL_OFFERS,
      ...SETTINGS_TOOL_OFFERS,
      ...SKILL_TOOL_OFFERS,
      ...CONVERSATION_TOOL_OFFERS,
      ...(botSpaces === undefined ? [] : SPACE_TOOL_OFFERS),
      ...connectorToolOffers(connectorSurface.tools(botId)),
    ],
    peers: {
      membership: (botId) => peerGroups.membership(botId),
      bot: peerBot,
      machine: (botId) => peerMachineOf(environments.status(botId)),
      pausedUntil: (botId, peerId) => peerPairPauses.until(botId, peerId),
      timezone: (botId) => registry.timezoneOf(botId),
    },
  })

  let sessionLogs: SessionLogReader | undefined
  ctx.inject(["sessionQuery"], (queryCtx) => {
    const query = (queryCtx as unknown as SessionQueryServices).sessionQuery
    const reader: SessionLogReader = async (sessionId, signal) => {
      let observation: SessionLog & Disposable
      try {
        observation = await query.observeSession(sessionId, { signal, projectionMode: "none" })
      } catch (error) {
        if ((error as { readonly code?: unknown }).code === SESSION_NOT_FOUND) return undefined
        throw error
      }
      try {
        return {
          inheritedEventCount: observation.inheritedEventCount,
          events: [...observation.events],
        }
      } finally {
        observation[Symbol.dispose]()
      }
    }
    queryCtx.effect(() => {
      sessionLogs = reader
      return () => {
        sessionLogs = undefined
      }
    }, "bot-core: session history of past conversations")
  })
  const mainView = createMainView({
    mainsOf: (botId) => registry.mainsOf(botId),
    async read(sessionId, signal) {
      if (sessionLogs === undefined) throw new Error("DSH's session history is not available")
      return sessionLogs(sessionId, signal)
    },
    async readImage(ref, signal) {
      if (imageReads === undefined) throw new Error("DSH's attachment store is not available")
      return (await imageReads.readImage(ref, signal)).data
    },
    encodeBase64: (data) =>
      Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64"),
    actions: {
      view(actionId) {
        const action = ledger.get(actionId)
        return action === undefined ? undefined : connectorApprovals.view(action)
      },
      subscribe: (listener) => connectorApprovals.subscribe(listener),
    },
    answers: {
      author(sessionId, callId) {
        const answer = answeredQuestions.find(sessionId, callId)
        if (answer === undefined) return undefined
        if (answer.via !== "channel") return { kind: "web" }
        return {
          kind: "channel",
          channel: channelCatalog.get(answer.channelId)?.name ?? answer.channelId,
        }
      },
      subscribe: (listener) =>
        answeredQuestions.subscribe((answer) => listener(answer.sessionId, answer.callId)),
    },
    undelivered: {
      unreached(botId, replyId) {
        return undelivered.list(botId).flatMap((record) =>
          record.output.kind === "reply" && record.output.reply.id === replyId
            ? [
                {
                  channel: channelCatalog.get(record.channelId)?.name ?? record.channelId,
                  message: record.message,
                  at: record.at,
                },
              ]
            : [],
        )
      },
      subscribe: (listener) => undelivered.subscribe(listener),
    },
    subscribe: (listener) => registry.subscribe(listener),
    signal: unload.signal,
  })
  events.on("session/event", (session: { id: string }, event: SessionLogEvent) =>
    mainView.sessionEvent(session.id, event),
  )
  new BotMainViewRemoteService(ctx, mainView)

  const botConversations = createBotConversations<LiveAgent>({
    sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
    agent: (agentId) => host.agents.get(agentId),
    botOf: sessionBotOf,
    kind: sessionKinds,
    reviews: reviewSessions,
    tools: createConversationTools({
      sources: (botId, callerId) =>
        ownerConversations(
          {
            kind: sessionKinds,
            sessionsOf: (id) => registry.sessionsOf(id),
            pastMain: (sessionId) => registry.pastMain(sessionId),
          },
          botId,
          callerId,
        ),
      reader: () => sessionLogs,
      timezone: (botId) => registry.timezoneOf(botId),
    }),
  })

  let botSpaces: BotSpaces | undefined
  const spaceListeners = new Set<(botId: string) => void>()
  let advertisedUrl: () => string | undefined = () => undefined
  ctx.inject(["webApp"], (appCtx) => {
    const { webApp } = appCtx as unknown as WebAppServices
    appCtx.effect(() => {
      advertisedUrl = () => webApp.getAdvertisedUrl()
      return () => {
        advertisedUrl = () => undefined
      }
    }, "bot-core: the advertised URL for Spaces")
  })
  const spacesDomain = await storage.open(() => services.storageDomain.open(SPACES_DOMAIN))
  const spaceApprovals = (subject: string, allowLabel: { en: string; ja?: string }) =>
    createOwnerApprovals({
      board: interactions,
      channelName: (channelId) => channelCatalog.get(channelId)?.name,
      kind: {
        subject,
        allowLabel,
        ownerOnly: "A Space's access is approved by the bot's owner only.",
        allowTurn: false,
      },
    })
  const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
  const spaceAvatar = createSpaceAvatars({
    rasterize: createSharpRasterizer(),
    avatarOf: (botId) => registry.get(botId)?.avatar,
    encodeBase64: (bytes) => Buffer.from(bytes).toString("base64"),
  })
  const spacesStorage = {
    spaces: storage.queue(),
    blobs: storage.queue(),
    lock: storage.lock(),
  }
  ctx.inject(["dshHomePath"], async (homeCtx) => {
    const { dshHomePath } = homeCtx as unknown as DshHomeServices
    const blobDirectory = dshHomePath("bot-core", "spaces", "blobs")
    await mkdir(blobDirectory, { recursive: true })
    const blobPath = (hash: string) => join(blobDirectory, hash)
    const opened = await openBotSpaces({
      storage: spacesStorage,
      tables: {
        spaces: spacesDomain.table("spaces"),
        revisions: spacesDomain.table("revisions"),
        access: spacesDomain.table("access"),
        kv: spacesDomain.table("kv"),
        spaceSettings: spacesDomain.table("settings"),
      },
      blobIo: {
        read: (hash) =>
          Readable.toWeb(createReadStream(blobPath(hash))) as ReadableStream<Uint8Array>,
        async write(hash, bytes) {
          const staging = join(blobDirectory, `.${hash}.${randomUUID()}`)
          await writeFile(staging, bytes)
          await rename(staging, blobPath(hash))
        },
        delete: (hash) => rm(blobPath(hash), { force: true }),
        list: () => readdir(blobDirectory),
      },
      sha256Hex,
      randomToken: () => randomBytes(32).toString("base64url"),
      wrapperScriptHash: createHash("sha256").update(WRAPPER_SCRIPT).digest("base64"),
      place(botId) {
        const fs = environmentOf(botId)?.fs
        const workspace = environments.current()?.workspace
        return fs === undefined || workspace === undefined
          ? undefined
          : { fs: fs as SpaceWorkspaceFs, workspace }
      },
      exists: (botId) => table.get(botId) !== undefined,
      bot(botId) {
        const record = table.get(botId)
        return record === undefined ? undefined : { name: record.name }
      },
      avatar: spaceAvatar,
      advertisedUrl: () => advertisedUrl(),
      notices: {
        async enqueue(botId, notice, space) {
          await outbox.enqueue(botId, "space", notice, { origin: { space } })
        },
        async withdraw(matches) {
          const withdrawn = await delivery.withdrawWhere(
            (entry) => entry.space !== undefined && matches(entry.space),
          )
          return withdrawn.reduce((sum, entry) => sum + (entry.space?.events ?? 0), 0)
        },
        pending(spaceId) {
          const botId = parseSpaceId(spaceId)?.botId
          if (botId === undefined) return 0
          return outbox
            .pending(botId)
            .reduce(
              (sum, entry) => sum + (entry.space?.spaceId === spaceId ? entry.space.events : 0),
              0,
            )
        },
      },
      tool: {
        sealed: (botId, token) => revisionTokens.get(botId)?.has(token) === true,
        session(botId, agentId) {
          const agent = host.agents.get(agentId)
          if (agent === undefined || sessionBotOf(agent) !== botId) return undefined
          return { sessionId: agentId, kind: sessionKindOf(sessionKinds, botId, agent) }
        },
        turn: (sessionId) => settingsTurns.of(sessionId),
      },
      tcp: (botId) => environmentOf(botId)?.tcp,
      async portAnswers(botId, port, signal) {
        const tcp = environmentOf(botId)?.tcp
        return tcp === undefined
          ? false
          : tcpPortAnswers(tcp, port, (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)), signal)
      },
      approvals: {
        visibility: spaceApprovals("space_visibility", PUBLISH_LABEL),
        visitorWrites: spaceApprovals("space_visitor_writes", ALLOW_WRITES_LABEL),
        link: spaceApprovals("space_link", LINK_LABEL),
        serve: spaceApprovals("space_serve", SERVE_LABEL),
      },
      newNonce: () => randomBytes(8).toString("hex"),
      now: Date.now,
      later: (ms, work) => later(work, Math.min(ms, MAX_TIMER_MS)),
      warn,
    })
    homeCtx.effect(() => {
      botSpaces = opened
      const offChange = opened.onChange((botId) => {
        for (const listener of [...spaceListeners]) listener(botId)
      })
      const offRegistry = registry.subscribe(() => {
        opened.manager
          .forget((botId) => table.get(botId) !== undefined)
          .catch((error: unknown) => {
            if (storageClosed(error)) return
            warn(`bot-core: could not forget the Spaces of deleted bots: ${String(error)}`)
          })
      })
      return () => {
        offRegistry()
        offChange()
        if (botSpaces === opened) botSpaces = undefined
        opened.dispose()
      }
    }, "bot-core: Spaces")
    new BotSpacesRemoteService(homeCtx, opened.panel)
    homeCtx.inject(["webServer"], (webCtx) => {
      const { webServer } = webCtx as unknown as WebServerServices
      webCtx.effect(
        () =>
          webServer.register({
            kind: "prefix",
            path: SPACE_ROUTE,
            async handler(request, response) {
              const aborted = new AbortController()
              response.on("close", () => aborted.abort())
              try {
                const result = await opened.handle(spaceRequestOf(request, aborted.signal))
                await writeSpaceResponse(request, response, result)
              } catch (error) {
                warn(`bot-core: a Space request failed: ${String(error)}`)
                if (!response.headersSent) response.writeHead(500, { "Cache-Control": "no-store" })
                response.end()
              }
            },
          }),
        "bot-core: Spaces route",
      )
      webCtx.effect(
        () =>
          webServer.registerUpgrade({
            path: SPACE_WS_PATH,
            async handler(request, socket, head) {
              const aborted = new AbortController()
              socket.once("close", () => aborted.abort())
              try {
                const result = await opened.upgrade(
                  spaceUpgradeAttemptOf(request, aborted.signal),
                  socket,
                  head,
                )
                writeUpgradeResult(socket, result)
              } catch (error) {
                warn(`bot-core: a Space WebSocket failed: ${String(error)}`)
                socket.destroy()
              }
            },
          }),
        "bot-core: Spaces WebSocket route",
      )
    })
  })
  const isSpaceTool = (name: string): name is SpaceToolName =>
    (SPACE_TOOL_NAMES as readonly string[]).includes(name)

  new BotService(ctx, {
    feedback: {
      available: (botId, token, agentId) => feedbackTool.available(botId, token, agentId),
      call: (botId, token, request) => feedbackTool.call(botId, token, request),
    },
    watchToolAvailability(botId, _token, listener, sources: readonly ToolAvailabilitySource[]) {
      const offs: (() => void)[] = []
      for (const source of new Set(sources)) {
        switch (source) {
          case "registry":
            offs.push(registry.subscribe(listener))
            break
          case "feedback":
            offs.push(feedbackStore.subscribe(listener))
            break
          case "vaults":
            offs.push(
              vaultStore.subscribe((changed) => {
                if (changed === undefined || changed === botId) listener()
              }),
            )
            break
        }
      }
      return () => {
        for (const off of offs) off()
      }
    },
    agentBelongsToBot(botId, agentId) {
      const agent = host.agents.get(agentId)
      return agent !== undefined && sessionBotOf(agent) === botId
    },
    spaces: {
      list: (botId) => botSpaces?.spaces(botId) ?? [],
      subscribe(listener) {
        spaceListeners.add(listener)
        return () => {
          spaceListeners.delete(listener)
        }
      },
      available: (botId, token, agentId, tool) =>
        isSpaceTool(tool) && botSpaces?.tools.available(botId, token, agentId, tool) === true,
      async call(botId, token, request, signal) {
        if (botSpaces === undefined) throw new Error("Spaces are not available on this Host")
        if (!isSpaceTool(request.tool)) throw new Error(`there is no Space tool "${request.tool}"`)
        return botSpaces.tools.call(botId, token, { ...request, tool: request.tool }, signal)
      },
    },
    describePrompt,
    settings: {
      register: (area) => settingsCatalog.register(area),
      list: () => settingsCatalog.list(),
      available: (botId, token, agentId) => settingsTool.available(botId, token, agentId),
      call: (botId, token, request, signal) => settingsTool.call(botId, token, request, signal),
    },
    conversations: {
      available: (botId, token, agentId) => botConversations.available(botId, token, agentId),
      call: (botId, token, request, signal) => botConversations.call(botId, token, request, signal),
    },
    notes: {
      call: (botId, token, request, signal) => botNotes.call(botId, token, request, signal),
      prepare: (botId, token, request, signal) => botNotes.prepare(botId, token, request, signal),
      pinned: (botId, token, agentId) => botNotes.pinned(botId, token, agentId),
    },
    connectors: {
      ...connectors,
      toolAvailable: (botId, token, agentId, name) =>
        connectors.toolAvailable(botId, token, shownAs(agentId), name),
    },
    connectionProviders: connectionProviders,
    connectionForget: { forgetProvider: (providerId) => connectionForget.provider(providerId) },
    mcpServers: { register: (backend) => mcpServers.register(backend) },
    connectionClient: (providerId) => oauthClients.view(providerId),
    registerConnectionClient: (providerId, origin) =>
      oauthClients.register(
        providerId,
        `${signInOriginOf(origin)}${CONNECTION_CALLBACK_PATH}`,
        AbortSignal.timeout(30_000),
      ),
    forgetConnectionClient: (providerId) => oauthClients.forget(providerId),
    connectionOpen,
    connectorEnvironment(botId) {
      if (table.get(botId) === undefined) throw new Error(`bot "${botId}" does not exist`)
      const state = environmentState(botId)
      if (!state.ready) throw new Error(`the bot's environment is not ready: ${state.reason}`)
      return botConnectorEnvironment(botId)
    },
    connectorConnections(botId, connectorId, providerId) {
      if (table.get(botId) === undefined) throw new Error(`bot "${botId}" does not exist`)
      const connector = connectorCatalog.get(connectorId)
      if (connector !== undefined) {
        return connectorAccounts
          .usable(botSubject(botId), connector)
          .map((record) => ({ connectionId: record.id, label: record.label }))
      }
      if (providerId === undefined) {
        throw new Error(`connector "${connectorId}" is not registered`)
      }
      return connectionStore
        .assigned(botSubject(botId))
        .filter(
          (record) =>
            record.provider === providerId &&
            record.authority.kind === "secret" &&
            record.services.includes(connectorId) &&
            record.status === "active",
        )
        .map((record) => ({ connectionId: record.id, label: record.label }))
    },
    vaults: {
      register: (provider) => vaultProviders.register(provider),
      list: () => vaultProviders.list(),
      ...vaultRows,
    },
    stayChannelSilent: (botId, token, request) => silencer.staySilent(botId, token, request),
    schedules: {
      available: (botId, token, agentId, tool) =>
        scheduleTools.available(botId, token, shownAs(agentId), tool),
      call: (botId, token, request) => scheduleTools.call(botId, token, request),
    },
    skills: {
      available: (botId, token, agentId) => botSkills.available(botId, token, agentId),
      call: (botId, token, request, signal) => botSkills.call(botId, token, request, signal),
      prepare: (botId, token, agentId, signal) => botSkills.prepare(botId, token, agentId, signal),
      list: (botId, token, signal) => botSkills.list(botId, token, signal),
      load: (botId, token, name, signal) => botSkills.load(botId, token, name, signal),
      watch: (botId, token, listener) => botSkills.watch(botId, token, listener),
    },
    managedSessions: {
      available: (botId, token, agentId) => managedTools.available(botId, token, shownAs(agentId)),
      call: (botId, token, request, signal) => managedTools.call(botId, token, request, signal),
    },
    peers: {
      available: (botId, token, agentId) => peerSend.available(botId, token, shownAs(agentId)),
      call: (botId, token, request) => peerSend.call(botId, token, request),
    },
    environmentServices,
    compactors,
    toolViews,
    mainPreparations,
    registry,
    botIds,
    channels: channelCatalog,
    templates: catalog,
    presetOf: presetState,
    onPresetChange: (listener) => realizer.subscribe(listener),
    previewPreset: (botId, change) => presetConfigurator.preview(botId, change),
    configurePreset: (botId, change) => presetConfigurator.configure(botId, change),
    createSession: (botId, options) => sessions.create(botId, options),
    models: {
      view: (botId) => botModels.view(botId),
      configure: (botId, change) => botModels.configure(botId, change),
      catalog: () => modelCatalog.read(),
      resolve: (choice) => botModels.resolve(choice),
      subscribe: (listener) => modelStore.subscribe(listener),
    },
    environments,
    web: {
      register: (backend) => webBackends.register(backend),
      list: () => webBackends.list(),
      status: () => webState.status(),
      subscribe: (listener) => webState.subscribe(listener),
      ready: (botId, token, capability) => webBridge.ready(botId, token, capability),
      search: (botId, token, request, signal) => webBridge.search(botId, token, request, signal),
      fetch: (botId, token, request, signal) => webBridge.fetch(botId, token, request, signal),
    },
  })
  wireHostNotifyMute(ctx, lifecycle)
  new BotsRemoteService(ctx, {
    lifecycle,
    update: (id, input) => registry.update(id, input),
    creationOptions: async () => ({
      options: creationConnectors.offer(),
      capacity: await initialSpecs.capacity(newBotId()),
    }),
    models: createModelPanel({
      models: botModels,
      catalog: modelCatalog,
      subscribe: (listener) => modelStore.subscribe(listener),
    }),
    createSession: (botId) => sessions.create(botId),
    setToolExecution: async (id, toolExecution) => {
      if (typeof id !== "string" || id === "") {
        throw new PresetConfigurationError("invalid", "the bot id must be text")
      }
      await presetConfigurator.configure(id, { toolExecution: toolExecution as BotToolExecution })
      const view = registry.get(id)
      if (view === undefined) {
        throw new PresetConfigurationError("not-found", `bot "${id}" is not listed`)
      }
      return view
    },
  })
  new BotOnboardingRemoteService(
    ctx,
    createOnboardingPanel({
      lock: storage.lock(),
      store: onboardingStore,
      version: releases.version,
      notes: releaseNotes,
      channels: welcomeChannels,
      create: (input) => lifecycle.create(input),
      discard: (botId) => lifecycle.discardCreate(botId),
      now: Date.now,
    }),
  )
  ctx.effect(
    () =>
      followWelcomeBot({
        store: onboardingStore,
        bots: {
          snapshot: () => lifecycle.snapshot(),
          subscribe: (listener) => lifecycle.subscribe(listener),
        },
        now: Date.now,
        warn,
      }),
    "bot-core: the welcome guide's bot",
  )

  const mainSessionOf = (botId: string) => table.get(botId)?.mainSessionId
  const activityOf = (sessionId: string) => host.agents.get(sessionId)?.status ?? "idle"
  const commands = createCommandRunner({
    mainSessionOf,
    agentOf(sessionId) {
      const agent = host.agents.get(sessionId)
      if (agent === undefined) return undefined
      const model = agent.model.current()
      const queued = [...agent.inbox.nextTurn, ...agent.inbox.nextStep].filter(
        (message) => message.source.kind === "user",
      ).length
      return { activity: agent.status, ...(model === undefined ? {} : { model }), queued }
    },
    async cancel(sessionId) {
      services.sessionController.cancel({ sessionId })
    },
    startNew: (botId) => mains.startNew(botId),
  })
  const inboundLimits = {
    imageLimits: () => imageLimits(),
    limits: config.channels.attachments,
  }
  const mainDelivery: MainDeliveryDeps = {
    shield: async (botId, sessionId, content) => ({
      ...content,
      text: await vaultGuard.shield({ botId, sessionId }, "inbound-message", content.text),
    }),
    activityOf,
    busyMode: (botId) => registry.busyDeliveryOf(botId),
    compose: (request, signal) =>
      composePrompt(
        {
          ...inboundLimits,
          inboxOf(botId) {
            const subprocess = environmentOf(botId)?.subprocess
            const workspace = environments.current()?.workspace
            if (subprocess === undefined || workspace === undefined) return undefined
            return {
              root: `${workspace}/${INBOX_DIRECTORY}`,
              writer: createShellInboxWriter(subprocess as EnvironmentWriteSubprocess, workspace),
            }
          },
          encodeBase64: (data) =>
            Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("base64"),
        },
        {
          botId: request.botId,
          source: request.source.id,
          capability: request.source.attachments,
          message: request.content,
          header: request.header,
        },
        signal,
      ),
    async prompt({ botId, sessionId, content, mode, requestId }, signal) {
      await services.sessionController.prompt(
        {
          requestId,
          sessionId,
          mode,
          content,
          clientTimeZone: registry.timezoneOf(botId),
        },
        signal,
      )
    },
    newRequestId: () => randomUUID(),
    origins,
    admit: (botId, work) => mains.admit(botId, work),
  }

  const mainInputLimits = (): MainInputLimits => {
    const images = imageLimits()
    return {
      maxCount: config.channels.attachments.maxCount,
      maxFileBytes: config.channels.attachments.maxFileBytes,
      maxMessageBytes: config.channels.attachments.maxMessageBytes,
      chunkBytes: MAIN_INPUT_CHUNK_BYTES,
      ...(images === undefined
        ? {}
        : {
            images: {
              mediaTypes: [...images.mediaTypes],
              maxImageBytes: images.maxImageBytes,
              maxImagesPerMessage: images.maxImagesPerMessage,
              maxMessageImageBytes: images.maxMessageImageBytes,
            },
          }),
    }
  }
  const mainInputStaging = createInputStaging({
    rules: () => ({
      ttlMs: MAIN_INPUT_STAGING_TTL_MS,
      chunkBytes: MAIN_INPUT_CHUNK_BYTES,
      check(attachments) {
        const plan = planAttachments(
          inboundLimits,
          webAttachmentCapability(mainInputLimits()),
          attachments,
        )
        return plan.ok ? undefined : plan.failure
      },
    }),
    now: Date.now,
    newId: () => `stage-${randomUUID()}`,
  })
  const mainInputChanges = new Set<() => void>()
  const publishMainInput = () => {
    for (const listener of [...mainInputChanges]) listener()
  }
  events.on("agent/status", ({ agent }: { agent: { id: string } }) => {
    for (const [, record] of table.entries()) {
      if (record.mainSessionId === agent.id) {
        publishMainInput()
        return
      }
    }
  })
  ctx.effect(() => registry.subscribe(publishMainInput), "bot-core: Main input of every bot")
  new BotMainInputRemoteService(
    ctx,
    createMainInputPanel({
      delivery: mainDelivery,
      staging: mainInputStaging,
      known: (botId) => registry.get(botId) !== undefined,
      mainSessionOf,
      activityOf,
      limits: mainInputLimits,
      stop: (botId) => commands.run(botId, "stop"),
      async readPending(botId, itemId) {
        const sessionId = mainSessionOf(botId)
        if (sessionId === undefined) return false
        const agent = host.agents.get(sessionId)
        if (agent === undefined) return false
        const message = [...agent.inbox.nextStep, ...agent.inbox.nextTurn].find(
          (entry) => entry.id === itemId,
        )
        if (message === undefined) return false
        if (!agent.inbox.remove(itemId)) return false
        agent.steer(message)
        return true
      },
      async discardPending(botId, itemId) {
        const sessionId = mainSessionOf(botId)
        if (sessionId === undefined) return false
        const agent = host.agents.get(sessionId)
        return agent === undefined ? false : agent.inbox.remove(itemId)
      },
      decodeBase64: (data) => new Uint8Array(Buffer.from(data, "base64")),
      now: Date.now,
      signal: unload.signal,
    }),
    (listener) => {
      mainInputChanges.add(listener)
      return () => {
        mainInputChanges.delete(listener)
      }
    },
  )

  let channelStatus: (botId: string) => readonly BotStatusChannel[] = () => []

  ctx.inject(["credentials"], async (channelsCtx) => {
    const channelStorage = createStorageLifetime()
    channelsCtx.effect(() => () => channelStorage.close(), "bot-core: channels storage")
    const credentials = (channelsCtx as unknown as CredentialServices).credentials
    const channelsDomain = await channelStorage.open(() =>
      services.storageDomain.open(CHANNELS_DOMAIN),
    )
    const settings = createChannelSettings({
      queue: channelStorage.queue(),
      lock: channelStorage.lock(),
      records: channelsDomain.table("channels"),
      vault: createSecretVault(credentials),
      now: Date.now,
      warn,
    })
    const sharedSettings = createSharedSettings({
      queue: channelStorage.queue(),
      lock: channelStorage.lock(),
      shared: channelsDomain.table("shared"),
      vault: createSharedSecretVault(credentials),
      now: Date.now,
      warn,
    })

    const conversation: ConversationDeps = {
      ...mainDelivery,
      mainSessionOf,
      run: (botId, command) => commands.run(botId, command),
      interactions,
    }
    const presentedReads = new AbortController()
    channelsCtx.effect(() => () => presentedReads.abort(), "bot-core: reads of presented files")
    const presentedDelivery = createPresentedDelivery({
      environmentOf(botId) {
        const environment = environmentOf(botId)
        const workspace = environments.current()?.workspace
        return environment === undefined || workspace === undefined
          ? undefined
          : { fs: environment.fs as EnvironmentFileSystem, workspace }
      },
      outlets,
      maxBytes: config.channels.files.maxBytes,
      signal: () =>
        AbortSignal.any([presentedReads.signal, AbortSignal.timeout(PRESENTED_READ_MS)]),
      async notify(botId, notice) {
        await outbox.enqueue(botId, "file", notice)
      },
      warn,
    })
    const feed = createMainFeed({
      botOfMainSession(sessionId) {
        for (const [botId, record] of table.entries()) {
          if (record.mainSessionId === sessionId) return botId
        }
        return undefined
      },
      isSilent: (sessionId) => turnSilence.isSilent(sessionId),
      isMaintenance: (sessionId, event) => maintenanceTurns.belongs(sessionId, event),
      originOf: (botId, requestId) => origins.targetsOf(botId, requestId),
      routing: createReplyRouting(),
      presented: createPresentedFiles(),
      held: createHeldReplies(),
      sequence: createChannelSequence({
        publish: (botId, output, targets) => outlets.publishTargets(botId, targets, output),
        warn,
      }),
      deliverFiles: (botId, targets, files) => presentedDelivery.deliver(botId, targets, files),
    })
    const channelEvents = channelsCtx as unknown as HostEvents
    channelEvents.on("session/event", (session: { id: string }, event: SessionEventLike) =>
      feed.sessionEvent(session.id, event),
    )

    const profiles = createProfileSync({
      bot: (botId) => registry.get(botId),
      enabled(botId, channelId) {
        const channel = channelCatalog.get(channelId)
        return channel !== undefined && settings.view(botId, channel).profileSync
      },
      renderer: createProfileRenderer({
        rasterize: createSharpRasterizer(),
        digest: (data) => createHash("sha256").update(data).digest("hex"),
      }),
      publish: (botId, channelId, output) => outlets.publishTo(botId, channelId, output),
      warn,
    })
    const hub = createChannelHub({
      channels: () => channelCatalog.list(),
      bots: () => registry.list(),
      settings,
      shared: sharedSettings,
      conversation,
      outlets,
      interactions,
      approvals: connectorApprovals,
      senders: senderAnswers,
      incidents: {
        open: (botId) =>
          vaultStore
            .incidents(botId)
            .filter((incident) => incident.acknowledgedAt === undefined)
            .reverse()
            .map(incidentView),
      },
      profiles,
      warn,
    })
    channelsCtx.effect(() => () => hub.dispose(), "bot-core: channel connections")
    const purge = () =>
      settings
        .purge((botId) => table.get(botId) !== undefined)
        .catch((error: unknown) => {
          if (storageClosed(error)) return
          warn(`bot-core: could not forget the channel settings of deleted bots: ${String(error)}`)
        })
    const sharedPanel = createSharedChannelPanel({
      channels: () => channelCatalog.list(),
      channel: (id) => channelCatalog.get(id),
      shared: sharedSettings,
      enabledBots: (channelId) => {
        const channel = channelCatalog.get(channelId)
        if (channel === undefined) return 0
        return registry.list().filter((bot) => settings.view(bot.id, channel).enabled).length
      },
      synced: () => hub.sync(),
      deadline: () => AbortSignal.timeout(CHANNEL_QUERY_MS),
    })
    const accountsWork = new AbortController()
    channelsCtx.effect(() => () => accountsWork.abort(), "bot-core: channel accounts")
    const accounts = createAccountReconciler({
      channels: () => channelCatalog.list(),
      ready: (channel) => sharedPanel.ready(channel),
      shared: (channel) => sharedPanel.values(channel),
      listed: (botId) => table.get(botId) !== undefined,
      signal: () => accountsWork.signal,
      warn,
    })
    const upgradeThenSync = () =>
      void Promise.all(
        channelCatalog.list().map(async (channel) => {
          try {
            await settings.upgrade(channel)
            if (channel.shared !== undefined) {
              await sharedSettings.upgrade({ id: channel.id, shared: channel.shared })
            }
          } catch (error) {
            warn(
              `bot-core: could not upgrade the settings of channel "${channel.id}": ${String(error)}`,
            )
          }
        }),
      ).then(() => {
        hub.sync()
        accounts.request()
      })
    channelsCtx.effect(() => channelCatalog.subscribe(upgradeThenSync), "bot-core: channels")
    channelsCtx.effect(
      () =>
        registry.subscribe(() => {
          hub.sync()
          profiles.refresh()
          void purge()
          accounts.request()
        }),
      "bot-core: channels of bots",
    )
    channelsCtx.effect(
      () =>
        settings.subscribe((botId) => {
          hub.sync()
          profiles.refresh(botId)
        }),
      "bot-core: channel settings",
    )
    channelsCtx.effect(
      () =>
        sharedSettings.subscribe((channelId) => {
          hub.sync()
          accounts.request(channelId)
        }),
      "bot-core: shared channel settings",
    )
    void purge()
    upgradeThenSync()

    const panel = createChannelPanel({
      channels: () => channelCatalog.list(),
      channel: (id) => channelCatalog.get(id),
      bot(botId) {
        const record = table.get(botId)
        return record === undefined ? undefined : { id: botId, name: record.name }
      },
      listed: (botId) => registry.get(botId) !== undefined,
      settings,
      hub,
      profiles,
      shared: sharedPanel,
      deadline: () => AbortSignal.timeout(CHANNEL_QUERY_MS),
    })
    channelsCtx.effect(
      () =>
        initialChannels.attach(
          createInitialChannels({
            channel: (id) => channelCatalog.get(id),
            defaults: () => sharedPanel.defaults(),
            shared: (channel) => sharedPanel.values(channel),
            configure: (botId, channelId, change) => panel.configure(botId, channelId, change),
            markFailed: (botId, channel, failure) =>
              settings.markInitialFailed(botId, channel, failure),
            deadline: () => AbortSignal.timeout(CHANNEL_QUERY_MS),
            now: Date.now,
            warn,
          }),
        ),
      "bot-core: channels of new bots",
    )
    channelsCtx.effect(() => {
      channelStatus = (botId) =>
        panel
          .snapshot(botId)
          .channels.filter((view) => view.enabled)
          .map((view) => ({
            name: view.channel.name,
            status: view.status,
            owners: [...ownersOf(view.channel, view.values)],
          }))
      return () => {
        channelStatus = () => []
      }
    }, "bot-core: channels in the bots' status")
    channelsCtx.effect(
      () =>
        settingsCatalog.include(
          200,
          channelAreas({ channels: () => channelCatalog.list(), panel }),
        ),
      "bot-core: settings of the channels",
    )
    channelsCtx.effect(
      () =>
        welcomeChannels.attach(async (botId, channelId, change) => {
          const result = await panel.configure(botId, channelId, change)
          if (!result.saved) throw new Error(result.reason.en)
        }),
      "bot-core: the welcome guide's channels",
    )
    new BotChannelsRemoteService(channelsCtx, { bots: panel, shared: sharedPanel }, (listener) => {
      const offs = [
        hub.subscribe(listener),
        profiles.subscribe(listener),
        settings.subscribe(listener),
        sharedSettings.subscribe(listener),
        channelCatalog.subscribe(listener),
        registry.subscribe(listener),
      ]
      return () => {
        for (const off of offs) off()
      }
    })
  })

  const guard = createMainGuard({
    registry,
    unarchive: (sessionId) => services.workspaceRegistry.unarchiveSession(sessionId),
    warn: (message) => ctx.logger.warn(message),
    later: (work) => {
      later(work, 0)
    },
  })
  events.on(
    "workspace/session-activity",
    (request: { sessionId: string }, next: () => Promise<unknown>) => guard.activity(request, next),
  )
  events.on("workspace/session-archived", (request: { sessionId: string }) =>
    guard.archived(request),
  )

  ctx.effect(
    () => async () => {
      halt()
      approvals.delegateAll()
      interactions.withdrawAll()
      lifecycle.dispose()
      environments.dispose()
      await realizer.dispose()
      isolation.dispose()
    },
    "bot-core: unload order",
  )
}
