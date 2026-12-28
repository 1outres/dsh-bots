import type { Context } from "@deepseek-ai/cordis"
import type { ConnectorHub } from "@loutres/dsh-connectors/contract"
import {
  connectorDefaultMailOf,
  type MailImports,
} from "@loutres/dsh-connectors-default/mail-service"
import type { ConnectorEventDelivery } from "../../shared/inbox"
import type { ConnectorLedger } from "../approvals/ledger"
import type { InboxEventRecord } from "../inbox/domain"
import { BotMigrationRemoteService } from "../remote"
import type { MigrationMarker, MigrationStepRecord } from "./domain"
import type { MigrationDeps } from "./engine"
import type { LegacyTableSet } from "./legacy/read"
import { createMigrationService, type MigrationService } from "./service"
import type { ReadCredential, ReadTable, WriteTable } from "./tables"

export interface MigrationWiringDeps {
  readonly ctx: Context
  readonly hub: ConnectorHub
  readonly openLegacy: () => Promise<LegacyTableSet>
  readonly openMcp: () => Promise<ReadTable>
  readonly migration: {
    readonly steps: WriteTable<MigrationStepRecord>
    readonly marker: WriteTable<MigrationMarker>
  }
  readonly inbox: {
    readonly events: WriteTable<InboxEventRecord>
    readonly deliveries: WriteTable<ConnectorEventDelivery>
  }
  readonly ledger: Pick<ConnectorLedger, "get" | "create" | "adopt">
  readonly bots: { exists(botId: string): boolean }
  readonly sessionClass: MigrationDeps["sessionClass"]
  readonly readCredential: () => ReadCredential | undefined
  readonly warn: (message: string) => void
  readonly now: () => number
}

export interface MigrationWiring {
  readonly service: MigrationService
}

export function createMigrationWiring(deps: MigrationWiringDeps): MigrationWiring {
  let mail: MailImports | undefined
  const service = createMigrationService({
    steps: deps.migration.steps,
    marker: deps.migration.marker,
    warn: deps.warn,
    engine: {
      hub: deps.hub,
      openLegacy: deps.openLegacy,
      openMcp: deps.openMcp,
      steps: deps.migration.steps,
      marker: deps.migration.marker,
      ledger: deps.ledger,
      inboxEvents: deps.inbox.events,
      inboxDeliveries: deps.inbox.deliveries,
      bots: deps.bots,
      sessionClass: deps.sessionClass,
      readCredential: deps.readCredential,
      mail: () => mail,
      now: deps.now,
      warn: deps.warn,
    },
  })
  new BotMigrationRemoteService(deps.ctx, service)
  deps.ctx.inject(["credentials"], (scope) => {
    scope.effect(() => {
      service.retry()
      return () => {}
    }, "bot-core: migration when the credentials appear")
  })
  deps.ctx.inject(["connectorDefaultMail"], (scope) => {
    scope.effect(() => {
      mail = connectorDefaultMailOf(scope)
      service.retry()
      return () => {
        mail = undefined
      }
    }, "bot-core: migration when the mail service appears")
  })
  deps.ctx.effect(() => {
    const stopAccounts = deps.hub.accounts.subscribe(service.retry)
    const stopEntries = deps.hub.entries.subscribe(service.retry)
    return () => {
      stopAccounts()
      stopEntries()
      service.dispose()
    }
  }, "bot-core: connector platform migration")
  service.start()
  return { service }
}
