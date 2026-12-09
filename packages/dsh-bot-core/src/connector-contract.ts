import type { InferArgs, ParameterSchemaSpec } from "@deepseek-ai/dsh-tools"
import type {
  ConnectionAccount,
  ConnectionIdentity,
  ConnectionProviderReadiness,
  ConnectorConnectionInfo,
  CredentialField,
  CredentialServerRule,
  ManagedSignInStep,
  OAuthClientRegistration,
} from "./shared/connections"
import type {
  BotCreationOption,
  ConnectorDefaultPermission,
  ConnectorEventKind,
  ConnectorJson,
  ConnectorPanelIcon,
  ConnectorPanelPresentation,
  ConnectorPreview,
  ConnectorSessions,
  ConnectorSettingField,
  ConnectorSettingValues,
  ConnectorStatus,
  ConnectorSubjectKind,
  ConnectorText,
  ConnectorToolFiles,
} from "./shared/connectors"
import type { BotEnvironmentMinimum } from "./shared/environment"
import type { ConnectorSender, SenderRecipient } from "./shared/senders"
import type { BotVaultAccess, SecretBytes } from "./vault-contract"

export * from "./shared/connections"
export type * from "./shared/connectors"
export type * from "./shared/senders"

interface BotConnectorBase<H> {
  readonly id: string
  readonly name: string
  readonly description?: ConnectorText
  readonly sessions: ConnectorSessions
  readonly settings?: readonly ConnectorSettingField[]
  readonly creationOption?: BotCreationOption
  readonly connections?: BotConnectorConnections
  readonly events?: BotConnectorEvents<H>
  readonly senders?: BotConnectorSenderSource<H>
  readonly panel?: BotConnectorPanel
  readonly status?: BotConnectorStatusSource
}

export interface BotOnlyConnector<A = undefined, H = OAuthAccess> extends BotConnectorBase<H> {
  readonly subjects: readonly ["bot"]
  readonly minimumSpec?: BotEnvironmentMinimum
  readonly preparation?: BotConnectorPreparation
  readonly requires?: readonly string[]
  readonly attachment?: BotConnectorAttachmentSource<A>
  readonly tools: readonly BotConnectorToolDefinition<BotConnectorBotRun<A, H>>[]
}

export interface SharedConnector<H = OAuthAccess> extends BotConnectorBase<H> {
  readonly subjects: readonly ConnectorSubjectKind[]
  readonly minimumSpec?: never
  readonly preparation?: never
  readonly requires?: never
  readonly attachment?: never
  readonly tools: readonly BotConnectorToolDefinition<BotConnectorRun<H>>[]
}

export type BotConnector<A = undefined, H = OAuthAccess> =
  | BotOnlyConnector<A, H>
  | SharedConnector<H>

export interface RegisteredConnector
  extends Omit<BotOnlyConnector<unknown, unknown>, "subjects" | "tools"> {
  readonly subjects: readonly ConnectorSubjectKind[]
  readonly tools: readonly BotConnectorToolDefinition<BotConnectorRun<unknown>>[]
}

export interface BotConnectorPanel {
  readonly title: ConnectorText
  readonly icon: ConnectorPanelIcon
  readonly presentation: ConnectorPanelPresentation
  readonly streams: readonly BotConnectorStream[]
}

export interface BotConnectorStreamDefinition<Up> {
  readonly name: string
  parse(item: unknown): Up
  open(stream: BotConnectorStreamRun<Up>): AsyncIterable<ConnectorJson>
}

export type BotConnectorStream = BotConnectorStreamDefinition<unknown>

export interface BotConnectorStreamRun<Up> extends BotConnectorBotContext {
  readonly uplink: AsyncIterable<Up>
}

export function connectorStream<Up>(stream: BotConnectorStreamDefinition<Up>): BotConnectorStream {
  return stream as BotConnectorStream
}

export interface BotConnectorStatusSource {
  read(botId: string): ConnectorStatus
  subscribe(listener: (botId: string) => void): () => void
}

export type BotConnectorConnections =
  | { readonly kind: "oauth"; readonly provider: string; readonly scopes: readonly string[] }
  | { readonly kind: "managed"; readonly provider: string }
  | { readonly kind: "credential"; readonly provider: string }
  | { readonly kind: "secret"; readonly provider: string }

export type BotConnectionProvider =
  | BotOAuthConnectionProvider
  | BotManagedConnectionProvider<unknown>
  | BotCredentialConnectionProvider<unknown>
  | BotSecretConnectionProvider<unknown>

export interface BotConnectionProviderBase {
  readonly id: string
  readonly name: string
  readonly services?: readonly string[]
  readonly identity?: ConnectionIdentity
  readonly development?: boolean
  readonly guide?: string
}

export interface BotOAuthConnectionProvider extends BotConnectionProviderBase {
  readonly kind: "oauth"
  readonly oauth: BotConnectionOAuth
  readonly client?: BotOAuthClientRule
  identify?(accessToken: string, signal: AbortSignal): Promise<ConnectionAccount>
}

export interface BotOAuthClientRegistration {
  readonly redirectUri: string
}

export type BotOAuthClientRule =
  | { readonly kind: "configured" }
  | {
      readonly kind: "registered"
      register(
        request: BotOAuthClientRegistration,
        signal: AbortSignal,
      ): Promise<OAuthClientRegistration>
    }

export interface BotManagedConnectionProvider<H> extends BotConnectionProviderBase {
  readonly kind: "managed"
  readonly readiness: ManagedReadinessSource
  readonly signIn: ManagedSignIn
  readonly accounts: ManagedAccountStates
  open(account: ManagedAccount, signal: AbortSignal): Promise<ManagedOpening<H>>
  remove(account: ManagedAccount, signal: AbortSignal): Promise<ManagedRemoval>
}

export interface ManagedReadinessSource {
  read(): ConnectionProviderReadiness
  subscribe(listener: () => void): () => void
}

export interface ManagedAccount {
  readonly connectionId: string
  readonly subject: string
  readonly reference: ConnectorJson
}

export interface ManagedSignIn {
  begin(request: ManagedSignInRequest, signal: AbortSignal): Promise<ManagedSignInSession>
}

export interface ManagedSignInRequest {
  readonly again?: ManagedAccount
}

export interface ManagedSignInSession {
  readonly first: ManagedSignInStep
  submit(stepId: string, answer: ManagedAnswer, signal: AbortSignal): Promise<ManagedSignInTurn>
  end(outcome: ManagedSignInOutcome): Promise<void>
}

export type ManagedSignInOutcome = "kept" | "discarded" | "stopped"

export type ManagedSignInTurn =
  | { readonly kind: "step"; readonly step: ManagedSignInStep; readonly problem?: ConnectorText }
  | {
      readonly kind: "done"
      readonly account: ConnectionAccount
      readonly reference: ConnectorJson
    }
  | { readonly kind: "failed"; readonly reason: ConnectorText }

export interface ManagedAnswer {
  readonly text: Readonly<Record<string, string>>
  readonly secrets: Readonly<Record<string, SecretBytes>>
}

export interface ManagedAccountStates {
  read(subject: string): ManagedAccountState
  subscribe(listener: (subject: string) => void): () => void
}

export type ManagedAccountState =
  | { readonly kind: "active" }
  | { readonly kind: "signed-out"; readonly reason: string }
  | { readonly kind: "missing" }
  | { readonly kind: "failing"; readonly reason: string }

export type ManagedOpening<H> =
  | { readonly ok: true; readonly access: H; release(): Promise<void> }
  | { readonly ok: false; readonly reason: string }

export type ManagedRemoval =
  | { readonly removed: true }
  | { readonly removed: false; readonly reason: string }

export interface BotCredentialConnectionProvider<H> extends BotConnectionProviderBase {
  readonly kind: "credential"
  readonly server: CredentialServerRule
  readonly fields: readonly CredentialField[]
  readonly http: CredentialHttpScheme
  verify(check: CredentialCheck, signal: AbortSignal): Promise<CredentialVerification>
  open(opened: CredentialOpened): H
}

export interface BotSecretConnectionProvider<H> extends BotConnectionProviderBase {
  readonly kind: "secret"
  readonly fields: readonly CredentialField[]
  open(opened: SecretOpened): H
}

export interface SecretOpened {
  readonly info: ConnectorConnectionInfo
  readonly values: Readonly<Record<string, SecretBytes>>
}

export type CredentialAuthorization =
  | { readonly kind: "bearer" }
  | { readonly kind: "header"; readonly name: string }

export interface CredentialHttpScheme {
  readonly secret: string
  readonly authorization: CredentialAuthorization
  readonly rejected: readonly number[]
}

export interface CredentialCheck {
  readonly server: string
  readonly parameters: Readonly<Record<string, string>>
  readonly http: CredentialHttp
}

export type CredentialVerification =
  | { readonly ok: true; readonly account?: ConnectionAccount; readonly label?: string }
  | { readonly ok: false; readonly reason: ConnectorText }

export interface CredentialOpened {
  readonly info: ConnectorConnectionInfo
  readonly server: string
  readonly parameters: Readonly<Record<string, string>>
  readonly http: CredentialHttp
}

export interface CredentialHttp {
  request(request: CredentialRequest): Promise<CredentialResponse>
}

export type CredentialMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

export type CredentialBody =
  | { readonly kind: "json"; readonly value: ConnectorJson }
  | { readonly kind: "bytes"; readonly type: string; readonly data: Uint8Array }

export interface CredentialRequest {
  readonly method: CredentialMethod
  readonly path: string
  readonly query?: Readonly<Record<string, string>>
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: CredentialBody
  readonly maxResponseBytes: number
  readonly timeoutMs: number
  readonly signal: AbortSignal
}

export interface CredentialResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Uint8Array
  readonly truncated: boolean
}

export const CREDENTIAL_METHODS: readonly CredentialMethod[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]

export const MAX_CREDENTIAL_RESPONSE_BYTES = 32 * 1024 * 1024

export const MAX_CREDENTIAL_TIMEOUT_MS = 120_000

export interface BotConnectionOAuth {
  readonly authorizationEndpoint: string
  readonly tokenEndpoint: string
  readonly revocationEndpoint?: string
  readonly identityScopes: readonly string[]
  readonly authorizationParameters?: Readonly<Record<string, string>>
  readonly tokenParameters?: Readonly<Record<string, string>>
}

export interface OAuthAccess {
  token(options?: { readonly refresh?: boolean }): Promise<string>
  reject(reason: ConnectorText): Promise<void>
}

export interface BotConnectorConnection<H = OAuthAccess> {
  readonly info: ConnectorConnectionInfo
  readonly access: H
}

export interface BotOpenedConnection<H = unknown> {
  readonly provider: string
  readonly connection: BotConnectorConnection<H>
  release(): Promise<void>
}

export type BotConnectionOpener = (connectionId: string) => Promise<BotOpenedConnection>

export type ConnectorSenderKind = "email"

export interface BotConnectorSenderSource<H = OAuthAccess> {
  readonly kind: ConnectorSenderKind
  readonly verification: ConnectorText
  recipients(lookup: BotConnectorRecipientLookup<H>): Promise<BotConnectorRecipients>
}

export interface BotConnectorRecipientLookup<H = OAuthAccess> {
  readonly connection: BotConnectorConnection<H>
  readonly limit: number
  readonly signal: AbortSignal
}

export interface BotConnectorRecipients {
  readonly scanned: number
  readonly recipients: readonly SenderRecipient[]
}

export interface BotConnectorSenders {
  screen(): BotConnectorSenderScreen
  require(sender: ConnectorSender, item: string): void
}

export interface BotConnectorSenderScreen {
  admits(sender: ConnectorSender): boolean
  note(): string | undefined
}

export interface BotConnectorEvents<H = OAuthAccess> {
  readonly kinds: readonly ConnectorEventKind[]
  readonly delivery: "notify" | "queue"
  readonly intervalMs: number
  poll(
    source: BotConnectorEventSource<H>,
    cursor: ConnectorJson | undefined,
  ): Promise<BotConnectorPoll>
}

export interface BotConnectorEventSource<H = OAuthAccess> {
  readonly connection: BotConnectorConnection<H>
  readonly signal: AbortSignal
}

export interface BotConnectorPoll {
  readonly events: readonly ConnectorEvent[]
  readonly cursor: ConnectorJson
  readonly gap?: string
}

export interface ConnectorEvent {
  readonly key: string
  readonly kind: string
  readonly occurredAt: number
  readonly summary: string
  readonly ref: ConnectorJson
  readonly own?: boolean
  readonly sender?: ConnectorSender
}

export type ConnectorRunSubject =
  | { readonly kind: "bot"; readonly id: string; readonly name: string }
  | { readonly kind: "workspace"; readonly id: string; readonly title: string }

export type BotRunSubject = Extract<ConnectorRunSubject, { readonly kind: "bot" }>

export interface BotConnectorContext {
  readonly subject: ConnectorRunSubject
  readonly settings: ConnectorSettingValues
  readonly files: BotConnectorFiles
  readonly signal: AbortSignal
}

export interface BotConnectorBotContext extends BotConnectorContext {
  readonly subject: BotRunSubject
  readonly files: BotConnectorEnvironment
  readonly environment: BotConnectorEnvironment
}

export interface BotConnectorPreparation {
  prepare(context: BotConnectorBotContext, progress: (step: string) => void): Promise<void>
  readonly hint?: ConnectorText
  unprepare?(context: BotConnectorBotContext): Promise<void>
}

export interface BotConnectorAttachmentSource<A> {
  open(context: BotConnectorBotContext): Promise<BotConnectorAttachment<A>>
}

export interface BotConnectorAttachment<A> {
  readonly value: A
  readonly ended?: Promise<unknown>
  dispose(): Promise<void>
}

export interface BotConnectorReadOptions {
  readonly maxBytes: number
  readonly signal?: AbortSignal
}

export interface BotConnectorWriteOptions {
  readonly mode?: number
  readonly signal?: AbortSignal
}

export interface BotConnectorFiles {
  readonly workspace: string
  readFile(path: string, options: BotConnectorReadOptions): Promise<Uint8Array>
  writeFile?(path: string, data: Uint8Array, options?: BotConnectorWriteOptions): Promise<void>
}

export interface BotConnectorEnvironment extends BotConnectorFiles {
  exec(command: BotEnvironmentCommand): Promise<BotEnvironmentCommandResult>
  spawn(process: BotEnvironmentSpawn): Promise<BotEnvironmentProcess>
  writeFile(path: string, data: Uint8Array, options?: BotConnectorWriteOptions): Promise<void>
}

export interface BotEnvironmentCommand {
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  readonly stdin?: Uint8Array
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  readonly signal?: AbortSignal
}

export interface BotEnvironmentCommandResult {
  readonly exitCode: number | null
  readonly signal: string | null
  readonly timedOut: boolean
  readonly stdout: Uint8Array
  readonly stdoutTruncated: boolean
  readonly stderr: string
}

export interface BotEnvironmentSpawn {
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly env?: Readonly<Record<string, string>>
  readonly signal: AbortSignal
}

export interface BotEnvironmentProcess {
  readonly stdin: {
    write(data: Uint8Array): Promise<void>
    end(): Promise<void>
  }
  readonly stdout: AsyncIterable<Uint8Array>
  stderr(): string
  readonly done: Promise<{ readonly exitCode: number | null; readonly signal: string | null }>
  terminate(): void
}

export interface BotConnectorAskTiming {
  readonly waitMs?: number
  readonly ttlMs?: number
}

export const DEFAULT_ASK_WAIT_MS = 60_000
export const DEFAULT_ASK_TTL_MS = 24 * 60 * 60_000
export const MAX_ASK_WAIT_MS = 10 * 60_000
export const MAX_ASK_TTL_MS = 30 * 24 * 60 * 60_000

export const DEFAULT_RESULT_CHARS = 32_000
export const MAX_RESULT_CHARS = 256_000

export type BotConnectorTrigger =
  | { readonly kind: "call" }
  | {
      readonly kind: "approval"
      readonly actionId: string
      readonly approvedAt: number
      readonly snapshot?: ConnectorJson
    }

export interface BotConnectorRun<H = OAuthAccess> extends BotConnectorContext {
  readonly trigger: BotConnectorTrigger
  readonly caller?: BotConnectorCaller
  readonly connection?: BotConnectorConnection<H>
  readonly senders?: BotConnectorSenders
}

export interface BotConnectorBotRun<A = undefined, H = OAuthAccess>
  extends BotConnectorRun<H>,
    BotConnectorBotContext {
  readonly subject: BotRunSubject
  readonly files: BotConnectorEnvironment
  readonly attachment: A
  readonly vault?: BotVaultAccess
}

export interface BotConnectorCaller {
  readonly sessionId: string
  readonly images: BotConnectorImages
}

export interface BotConnectorImages {
  admit(image: BotConnectorImageInput): Promise<BotConnectorImageAdmission>
}

export interface BotConnectorImageInput {
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"
  readonly data: Uint8Array
  readonly name?: string
}

export type BotConnectorImageAdmission =
  | { readonly ok: true; readonly image: BotConnectorImage }
  | { readonly ok: false; readonly reason: string }

export interface BotConnectorImage {
  readonly id: string
  readonly width: number
  readonly height: number
  readonly source: { readonly width: number; readonly height: number }
}

export interface BotConnectorResult {
  readonly text?: string
  readonly data?: ConnectorJson
  readonly images?: readonly BotConnectorImage[]
}

export type BotConnectorRecheck =
  | { readonly proceed: true }
  | { readonly proceed: false; readonly reason: string }

export interface BotConnectorJsonSchema {
  readonly type: "object"
  readonly [keyword: string]: unknown
}

export type BotConnectorJsonArgs = { readonly [key: string]: ConnectorJson }

export interface BotConnectorToolBase<Args, R> {
  readonly name: string
  readonly description: string
  readonly permission: ConnectorDefaultPermission
  readonly ask?: BotConnectorAskTiming
  readonly exclusive?: string
  readonly readOnly?: boolean
  readonly maxResultChars?: number
  readonly vault?: true
  readonly files?: ConnectorToolFiles
  snapshot?(args: Args, run: R): Promise<ConnectorJson>
  preview(args: Args, snapshot: ConnectorJson | undefined): ConnectorPreview
  recheck?(args: Args, run: R): Promise<BotConnectorRecheck>
  execute(args: Args, run: R): Promise<BotConnectorResult>
}

export interface BotConnectorTool<
  S extends ParameterSchemaSpec = ParameterSchemaSpec,
  R = BotConnectorRun,
> extends BotConnectorToolBase<InferArgs<S>, R> {
  readonly parameters: S
  readonly inputSchema?: never
}

export interface BotConnectorSchemaTool<R = BotConnectorRun>
  extends BotConnectorToolBase<BotConnectorJsonArgs, R> {
  readonly inputSchema: BotConnectorJsonSchema
  readonly parameters?: never
}

export type BotConnectorToolDefinition<R = BotConnectorRun> =
  | BotConnectorTool<ParameterSchemaSpec, R>
  | BotConnectorSchemaTool<R>

function toolBuilder<R>() {
  return {
    tool<const S extends ParameterSchemaSpec>(
      tool: BotConnectorTool<S, R>,
    ): BotConnectorToolDefinition<R> {
      return tool as BotConnectorTool<ParameterSchemaSpec, R>
    },
    schemaTool(tool: BotConnectorSchemaTool<R>): BotConnectorToolDefinition<R> {
      return tool
    },
  }
}

export function connectorTools<H = OAuthAccess>() {
  return toolBuilder<BotConnectorRun<H>>()
}

export function botConnectorTools<A = undefined, H = OAuthAccess>() {
  return toolBuilder<BotConnectorBotRun<A, H>>()
}

export function defineConnectorTool<const S extends ParameterSchemaSpec>(
  tool: BotConnectorTool<S>,
): BotConnectorToolDefinition {
  return connectorTools().tool(tool)
}
