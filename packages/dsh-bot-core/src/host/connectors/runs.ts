import type {
  BotConnectorBotContext,
  BotConnectorBotRun,
  BotConnectorContext,
  BotConnectorEnvironment,
  BotConnectorFiles,
  BotConnectorRun,
  BotConnectorSenders,
  BotConnectorTrigger,
} from "../../connector-contract"
import {
  type BotSubject,
  botSubject,
  type ConnectorSubject,
  type WorkspaceSubject,
} from "../../shared/connectors"
import type { OpenedConnection } from "../connections/access"
import type { ConnectionRecord } from "../connections/domain"
import type { VaultAccessContext, VaultRun } from "../vaults/access"
import type { ConnectorAttachments } from "./attachments"
import type { CatalogConnector, CatalogTool } from "./catalog"
import type { RunImages } from "./images"
import type { ConnectorSettings } from "./settings"

export interface PreparedRun {
  readonly run: BotConnectorRun<unknown>
  readonly images?: RunImages
  release(): void
}

export interface RunPurpose {
  readonly kind: "execute" | "snapshot"
  readonly callerSessionId?: string
  readonly connection?: ConnectionRecord
}

export interface ConnectorRunsDeps {
  bot(botId: string): { readonly id: string; readonly name: string } | undefined
  workspace(workspaceId: string): { readonly id: string; readonly title: string } | undefined
  settings: Pick<ConnectorSettings, "view">
  environment(botId: string): BotConnectorEnvironment
  workspaceFiles(sessionId: string): BotConnectorFiles
  attachments: Pick<ConnectorAttachments, "get">
  images(sessionId: string, signal: AbortSignal): RunImages
  connection(record: ConnectionRecord, signal: AbortSignal): Promise<OpenedConnection>
  senders(connectionId: string): BotConnectorSenders
  vault(context: VaultAccessContext): VaultRun
}

export interface ConnectorRuns {
  context(
    botId: string,
    connector: CatalogConnector,
    signal: AbortSignal,
  ): BotConnectorBotContext | undefined
  prepare(
    subject: ConnectorSubject,
    entry: CatalogTool,
    trigger: BotConnectorTrigger,
    signal: AbortSignal,
    purpose: RunPurpose,
  ): Promise<PreparedRun>
}

interface SubjectBase {
  readonly context: BotConnectorContext
  readonly extra: Partial<Pick<BotConnectorBotRun<unknown, unknown>, "attachment" | "vault">>
  release(): void
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function createConnectorRuns(deps: ConnectorRunsDeps): ConnectorRuns {
  const context = (
    botId: string,
    connector: CatalogConnector,
    signal: AbortSignal,
  ): BotConnectorBotContext | undefined => {
    const bot = deps.bot(botId)
    if (bot === undefined) return undefined
    const environment = deps.environment(botId)
    return {
      subject: { kind: "bot", id: bot.id, name: bot.name },
      settings: deps.settings.view(botSubject(botId), connector).values,
      files: environment,
      environment,
      signal,
    }
  }

  const botBase = async (
    subject: BotSubject,
    entry: CatalogTool,
    signal: AbortSignal,
    purpose: RunPurpose,
  ): Promise<SubjectBase> => {
    const { connector } = entry
    const { botId } = subject
    const base = context(botId, connector, signal)
    if (base === undefined) throw new Error("the bot no longer exists")
    let attachment: unknown
    try {
      attachment = await deps.attachments.get(botId, connector, (lifetime) => ({
        ...base,
        signal: lifetime,
      }))
    } catch (error) {
      throw new Error(`${connector.name} could not start for this bot: ${messageOf(error)}`)
    }
    const { callerSessionId } = purpose
    const vault =
      purpose.kind === "execute" && entry.tool.vault === true
        ? deps.vault({
            botId,
            connector: connector.id,
            tool: entry.name,
            ...(callerSessionId === undefined ? {} : { sessionId: callerSessionId }),
            signal,
          })
        : undefined
    return {
      context: base,
      extra: { attachment, ...(vault === undefined ? {} : { vault: vault.access }) },
      release: () => vault?.release(),
    }
  }

  const workspaceBase = (
    subject: WorkspaceSubject,
    entry: CatalogTool,
    signal: AbortSignal,
    purpose: RunPurpose,
  ): SubjectBase => {
    const workspace = deps.workspace(subject.workspaceId)
    if (workspace === undefined) throw new Error("the Workspace no longer exists")
    if (purpose.callerSessionId === undefined) {
      throw new Error("a connector run in a Workspace needs the session that called it")
    }
    return {
      context: {
        subject: { kind: "workspace", id: workspace.id, title: workspace.title },
        settings: deps.settings.view(subject, entry.connector).values,
        files: deps.workspaceFiles(purpose.callerSessionId),
        signal,
      },
      extra: {},
      release: () => {},
    }
  }

  return {
    context,
    async prepare(subject, entry, trigger, signal, purpose) {
      const { callerSessionId, connection } = purpose
      const { connector } = entry
      const base =
        subject.kind === "bot"
          ? await botBase(subject, entry, signal, purpose)
          : workspaceBase(subject, entry, signal, purpose)
      const images =
        callerSessionId === undefined ? undefined : deps.images(callerSessionId, signal)
      let opened: OpenedConnection | undefined
      try {
        opened = connection === undefined ? undefined : await deps.connection(connection, signal)
      } catch (error) {
        base.release()
        throw error
      }
      const run: BotConnectorRun<unknown> = {
        ...base.context,
        ...base.extra,
        trigger,
        ...(images === undefined || callerSessionId === undefined
          ? {}
          : { caller: { sessionId: callerSessionId, images: images.images } }),
        ...(opened === undefined ? {} : { connection: opened.connection }),
        ...(connection === undefined || connector.senders === undefined
          ? {}
          : { senders: deps.senders(connection.id) }),
      }
      const release = () => {
        base.release()
        void opened?.release()
      }
      return images === undefined ? { run, release } : { run, images, release }
    },
  }
}
