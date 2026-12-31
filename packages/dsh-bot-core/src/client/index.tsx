import { createActionsModel } from "./approvals/actions-model"
import { createActionsHub } from "./approvals/hub"
import { watchWaiting } from "./approvals/waiting"
import { createBotDeletion } from "./bot-deletion"
import { createChannelQueries } from "./channel-queries"
import { createChannelsHub } from "./channels-hub"
import { createChannelsModel } from "./channels-model"
import { createSharedChannelsFeed } from "./channels-shared/model"
import { createConnectorPanelsHub, createConnectorPanelsModel } from "./connector-panels/model"
import { createEnvironmentClient } from "./environment/client"
import { createExitsClient } from "./exits/client"
import { createFeedbackFeed } from "./feedback/model"
import { createGroupsFeed } from "./groups/model"
import { createHeartbeatClient } from "./heartbeat/client"
import { en, ja } from "./i18n"
import { wireInboxTarget } from "./inbox/wire"
import { createInquiriesHub, createInquiriesModel } from "./inquiries/model"
import { watchInquiryWaiting } from "./inquiries/waiting"
import { createMainsClient } from "./mains/client"
import { watchManagedSessions } from "./managed-sessions"
import { createBotMenuOpener, registerBotMenu } from "./menu"
import { registerMenuIcons } from "./menu-icons"
import { createMigrationClient } from "./migration/client"
import { createModelsHub, createModelsModel, modelCatalogReader } from "./models/feed"
import { createNoticeStore } from "./notices"
import { derive } from "./observable"
import { createSessionArchive } from "./session-archive"
import { snapshotOf } from "./session-classification"
import { createSessionMenuOpener } from "./session-menu"
import { createSettingChangesClient } from "./setting-changes/client"
import { createLockdownStatus } from "./sidebar/lockdown-status"
import { createSkillsClient } from "./skills/client"
import { mountBotCoreRemote, watchBots } from "./store"
import type { ClientContext } from "./types"
import { createBotVaultsHub, createVaultsFeed, openIncidentsOf } from "./vaults/model"
import { createVmHostClient } from "./vm-host/client"
import { createWebLookupFeed } from "./web/feed"
import { wireArchive } from "./wiring/archive"
import { createBotActions, createBotsFace, wireBotsSection } from "./wiring/bots-face"
import { wireSharedChannels } from "./wiring/channels-shared"
import { wireClassification } from "./wiring/classification"
import { wireComposerSeats } from "./wiring/composer-seats"
import { wireConnectorPanels } from "./wiring/connector-panels"
import { channelDefaults, createDialogStores, creationOptions, wireDialogs } from "./wiring/dialogs"
import { wireDrawer } from "./wiring/drawer"
import { wireDshSettings } from "./wiring/dsh-settings"
import { wireEnvironment } from "./wiring/environment"
import { wireExits } from "./wiring/exits"
import { wireFeedback } from "./wiring/feedback"
import { wireFiles } from "./wiring/files"
import { wireGlobalSettings } from "./wiring/global-settings"
import { wireGroups } from "./wiring/groups"
import { wireHeartbeat } from "./wiring/heartbeat"
import { wireInbox } from "./wiring/inbox"
import { wireInteractions } from "./wiring/interactions"
import { createProgressView, wireLifecycle } from "./wiring/lifecycle"
import { wireMainComposer } from "./wiring/main-composer"
import { wireMainView } from "./wiring/main-view"
import { wireMains } from "./wiring/mains"
import { wireManagedWaits } from "./wiring/managed-waits"
import { wireMessageOrigin } from "./wiring/message-origin"
import { wireMigration } from "./wiring/migration"
import { wireNotes } from "./wiring/notes"
import { wireNotifyMute } from "./wiring/notify"
import { wireOnboarding } from "./wiring/onboarding"
import { wirePanels } from "./wiring/panels"
import { NAMESPACE } from "./wiring/plugin"
import { wireQueueDock } from "./wiring/queue-dock"
import { wireReading } from "./wiring/reading"
import { wireRightbar } from "./wiring/rightbar"
import { createSettingsScreens } from "./wiring/screens"
import { wireSettingChanges } from "./wiring/setting-changes"
import { wireSettings } from "./wiring/settings"
import { wireShell } from "./wiring/shell"
import { wireSkills } from "./wiring/skills"
import { wireSpaces } from "./wiring/spaces"
import { wireStyles } from "./wiring/styles"
import { wireVmHost } from "./wiring/vm-host"
import { wireWebLookup } from "./wiring/web"
import { registerWorkspaceManagedMark, registerWorkspaceSessionMenu } from "./workspace-sessions"
import { watchWorkspaces } from "./workspaces"

export const inject = [
  "slots",
  "locale",
  "remote",
  "connection",
  "sessions",
  "workspaces",
  "uiWorkspace",
  "contextMenus",
  "uiSession",
  "layout",
]

export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NAMESPACE, { en, ja }), "bot-core: dictionaries")

  const remote = mountBotCoreRemote(ctx)
  const bots = watchBots(remote, ctx.connection.generation)
  ctx.effect(() => () => bots.dispose(), "bot-core: bots store")
  wireStyles(ctx, bots)
  wireNotifyMute(ctx, bots)
  const actionWaiting = watchWaiting(remote, ctx.connection.generation)
  ctx.effect(() => () => actionWaiting.dispose(), "bot-core: waiting connector actions")
  const inquiryWaiting = watchInquiryWaiting(remote, ctx.connection.generation)
  ctx.effect(() => () => inquiryWaiting.dispose(), "bot-core: waiting inquiries")
  const waiting = derive([actionWaiting, inquiryWaiting], (actions, inquiries) => {
    const total: Record<string, number> = { ...actions }
    for (const [botId, count] of Object.entries(inquiries))
      total[botId] = (total[botId] ?? 0) + count
    return total
  })
  const inquiries = createInquiriesHub((botId) =>
    createInquiriesModel({ mount: remote, generation: ctx.connection.generation }, botId),
  )
  const approvals = createActionsHub((botId) =>
    createActionsModel({ mount: remote, generation: ctx.connection.generation }, botId),
  )

  const connectorPanels = createConnectorPanelsHub((botId) =>
    createConnectorPanelsModel({ mount: remote, generation: ctx.connection.generation }, botId),
  )
  const vaultDeps = { mount: remote, generation: ctx.connection.generation }
  const vaults = createVaultsFeed(vaultDeps)
  const logins = createBotVaultsHub(vaultDeps)
  const groups = createGroupsFeed(vaultDeps)
  const incidents = derive([vaults], openIncidentsOf)
  const progress = createProgressView()
  const classification = wireClassification(ctx, bots, progress)
  const migration = createMigrationClient({
    mount: remote,
    generation: ctx.connection.generation,
    origin: window.location.origin,
  })
  ctx.effect(() => () => migration.dispose(), "bot-core: migration status")
  const notices = createNoticeStore()
  wireLifecycle(ctx, { bots, binding: classification.binding, progress, notices })
  const menu = createBotMenuOpener(ctx.contextMenus)
  ctx.effect(() => () => menu.dispose(), "bot-core: bot menu opener")
  const dialogs = createDialogStores()
  const mains = createMainsClient(remote)
  const actions = createBotActions(ctx, bots, progress, mains, notices)
  const managed = watchManagedSessions(remote, ctx.connection.generation, actions.status)
  ctx.effect(() => () => managed.dispose(), "bot-core: managed sessions")
  wireInbox(ctx, { bots, managed, t: ctx.locale.bind(NAMESPACE) })
  wireInboxTarget(ctx, remote)
  const workspaces = watchWorkspaces(remote, ctx.connection.generation)
  ctx.effect(() => () => workspaces.dispose(), "bot-core: Workspace grants")
  const workspaceSessions = { bots, workspaces: ctx.workspaces.list, grants: workspaces, managed }
  registerWorkspaceSessionMenu(ctx, workspaceSessions, ctx.locale.bind(NAMESPACE))
  registerWorkspaceManagedMark(ctx, workspaceSessions)
  const archive = createSessionArchive({
    workspace: ctx.uiWorkspace,
    sessions: ctx.sessions.list,
    status: actions.status,
    notices,
  })
  const screens = createSettingsScreens(dialogs)
  const deletion = createBotDeletion({
    removeBot: actions.removeBot,
    deleted: (botId) => screens.bot.flow.dismiss(botId),
  })

  const lockdown = createLockdownStatus()
  const files = wireFiles(ctx, {
    remote,
    bots,
    classify: classification.classify,
    linksAvailable: lockdown.linksAvailable,
    generation: ctx.connection.generation,
  })
  wireRightbar(ctx, { classification, viewer: files.viewer, lockdown })
  wireInteractions(ctx, { remote, classification, managed })
  wireMessageOrigin(ctx, bots)
  const rightbar = derive([lockdown], (status) => status.registration)
  const surfaces = wirePanels(ctx, {
    bots,
    classify: classification.classify,
    viewer: files.viewer,
  })
  const reading = wireReading(ctx, { remote, generation: ctx.connection.generation })
  const mainView = wireMainView(ctx, {
    remote,
    bots,
    binding: classification.binding,
    connectors: connectorPanels,
    reading,
  })
  const managedWaits = wireManagedWaits(ctx, {
    bots,
    binding: classification.binding,
    managed,
    pending: ctx.uiSession.pendingInteractions,
  })
  const environment = createEnvironmentClient(remote)
  const exits = createExitsClient(remote)
  const shell = wireShell(ctx, {
    environment,
    classification,
    bots,
    rightbarRegistration: rightbar,
    files,
    notes: wireNotes(ctx, { remote, bots, classify: classification.classify }),
    openSettings: (botId, section) => screens.openSettings(botId, section),
    actions,
    progress,
    approvals,
    inquiries,
    panels: surfaces.panels,
    popovers: surfaces.popovers,
    settingsStack: screens.stack,
    connectorPanels: wireConnectorPanels(ctx, { remote, panels: connectorPanels, surfaces }),
    incidents,
    mainView,
    managedWaits: managedWaits.face,
  })

  const spaces = wireSpaces(ctx, { remote, bots, screens })
  const face = createBotsFace(ctx, {
    bots,
    registrations: {
      shell,
      rightbar,
      mainComposer: wireMainComposer(ctx, {
        remote,
        bots,
        binding: classification.binding,
        seenRequestIds: mainView.seenRequestIds,
      }),
      queueDock: wireQueueDock(ctx, { bots, binding: classification.binding }),
      managedWaits: managedWaits.status,
      ...wireComposerSeats(ctx, classification.occupies),
    },
    actions,
    dialogs,
    screens,
    menu,
    sessionMenu: createSessionMenuOpener(ctx.contextMenus),
    archive,
    notices,
    progress,
    waiting,
    reading,
    incidents,
    deletion,
    managed,
    spaces: spaces.face,
  })
  registerMenuIcons(ctx)
  registerBotMenu(ctx, face, ctx.locale.bind(NAMESPACE))
  wireArchive(ctx, { archive, notices, face })
  wireBotsSection(ctx, face)
  const readModelCatalog = modelCatalogReader(remote)
  const creation = {
    creationOptions: () => creationOptions(remote),
    modelCatalog: readModelCatalog,
    channelDefaults: () => channelDefaults(remote),
  }
  wireDialogs(ctx, { dialogs, actions, creation })
  const webLookup = createWebLookupFeed(remote)
  const channelQueries = createChannelQueries(remote)
  const sharedChannels = createSharedChannelsFeed({
    mount: remote,
    generation: ctx.connection.generation,
    queries: channelQueries,
  })
  wireSettings(ctx, {
    bots,
    screens,
    channels: createChannelsHub((botId) => createChannelsModel(remote, botId), channelQueries),
    vaults,
    logins,
    groups,
    models: createModelsHub((botId) =>
      createModelsModel({ mount: remote, generation: ctx.connection.generation }, botId),
    ),
    readCatalog: readModelCatalog,
    workspaces,
    actions,
    deletion,
  })
  wireMains(ctx, {
    mains,
    screens,
    startNewMain(botId) {
      const bot = snapshotOf(bots.getSnapshot())?.bots.find((item) => item.id === botId)
      if (bot !== undefined) void actions.startNewMain(bot)
    },
  })
  wireHeartbeat(ctx, { heartbeat: createHeartbeatClient(remote), screens })
  wireSkills(ctx, { skills: createSkillsClient(remote), screens })
  wireSettingChanges(ctx, { changes: createSettingChangesClient(remote), screens })
  wireEnvironment(ctx, { environment, exits, screens })
  wireWebLookup(ctx, webLookup, screens)
  wireSharedChannels(ctx, sharedChannels, screens)
  const vmHost = createVmHostClient(remote)
  wireVmHost(ctx, vmHost, screens)
  wireExits(ctx, exits, screens)
  wireGroups(ctx, { groups, bots }, screens)
  const feedback = createFeedbackFeed(vaultDeps)
  wireFeedback(ctx, feedback, screens)
  wireMigration(ctx, migration, screens, notices)
  const onboarding = wireOnboarding(ctx, {
    remote,
    bots,
    progress,
    pending: actions.pending,
    creation,
    web: webLookup,
    channelQueries,
    sharedChannels,
    vmHost,
    openSession: (sessionId) => ctx.uiWorkspace.openSession(sessionId),
  })
  wireGlobalSettings(ctx, screens)
  wireDshSettings(ctx, { openGlobalSettings: () => screens.openGlobalSettings(), feedback })
  wireDrawer(ctx, [
    dialogs.createDialog,
    dialogs.settings,
    dialogs.globalSettings,
    archive.confirming,
    deletion.asking,
    spaces.asking,
    onboarding,
  ])
}
