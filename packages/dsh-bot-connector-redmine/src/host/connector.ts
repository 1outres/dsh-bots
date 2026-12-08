import type { BotConnector } from "@1outres/dsh-bot-core"
import type { RedmineAccess } from "./access"
import { REDMINE_PROVIDER } from "./provider"
import { attachmentTools } from "./tools/attachments"
import { issueTools } from "./tools/issues"
import { readingTools } from "./tools/reading"
import { timeEntryTools } from "./tools/time-entries"
import { wikiTools } from "./tools/wiki"

export const REDMINE_CONNECTOR = "redmine"

export interface RedmineConnectorOptions {
  readonly maxUploadBytes: number
  readonly maxDownloadBytes: number
}

export function redmineConnector(
  options: RedmineConnectorOptions,
): BotConnector<undefined, RedmineAccess> {
  return {
    id: REDMINE_CONNECTOR,
    name: "Redmine",
    description: {
      en: "Search and read Redmine issues, projects, time entries and wiki pages as the bot's accounts, and upload files freely; creating, changing and deleting issues, time entries, wiki pages and attachments ask you first. Follow the format of the text you read. If you cannot tell, write short sentences and lists. Write @login mentions only when the user asks.",
      ja: "ボットの Redmine アカウントとして、チケット・プロジェクト・作業時間・Wiki を検索して読み、ファイルのアップロードは自由に行います。チケット・作業時間・Wiki・添付の作成・変更・削除は先に確認します。読んだ文の書式に合わせて書きます。分からないときは、書式によらず読める短い文と箇条書きで書きます。@login のメンションは、ユーザに頼まれたときだけ書きます。",
    },
    subjects: ["bot", "workspace"],
    sessions: "main",
    connections: { kind: "credential", provider: REDMINE_PROVIDER },
    tools: [
      ...readingTools(),
      ...attachmentTools(options),
      ...issueTools(),
      ...timeEntryTools(),
      ...wikiTools(),
    ],
  }
}
