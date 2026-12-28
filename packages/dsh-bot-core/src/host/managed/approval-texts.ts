import type { BotChannelText } from "../../shared/channels"
import { oneLine } from "../one-line"
import type { TurnOutsider } from "../turns/parties"
import type { SessionAction, SessionGoalChange, SessionQueueChange } from "./actions"

export const WORKSPACE_APPROVAL_REJECTED =
  "your owner declined this use of a Workspace session, so nothing was done. Do not do it another way; tell your owner if something is left to do"

export const WORKSPACE_APPROVAL_WITHDRAWN =
  "the approval was withdrawn before an answer, so nothing was done"

export const WORKSPACE_APPROVAL_NEEDED =
  "Workspace sessions are not listed: this turn took in a message from someone other than your owner, so each use of a Workspace session in it waits for your owner's approval."

export const WORKSPACE_OWNER_ONLY =
  "A use of a Workspace session is approved by the bot's owner only."

export const WORKSPACE_ALLOW_ONCE: BotChannelText = { en: "Allow once", ja: "今回だけ許可" }

const GIST_LENGTH = 300

type Text = { readonly en: string; readonly ja: string }

interface DetailLine {
  readonly label: Text
  readonly value: Text | string
}

const MARKDOWN_MARKS = /[\\`*_[\]<>~|#]/gu

export const plain = (text: string): string => text.replace(MARKDOWN_MARKS, (mark) => `\\${mark}`)

const gist = (text: string): string => {
  const line = oneLine(text).replace(/\s+/gu, " ")
  return plain(line.length <= GIST_LENGTH ? line : `${line.slice(0, GIST_LENGTH - 1)}…`)
}

const withSubagent = (text: Text, subagent: string | undefined): Text =>
  subagent === undefined
    ? text
    : {
        en: `${text.en} (subagent ${plain(subagent)})`,
        ja: `${text.ja}（サブエージェント ${plain(subagent)}）`,
      }

const QUEUE_TEXTS: { readonly [Change in SessionQueueChange]: (id: string) => Text } = {
  edit: (id) => ({ en: `Rewrite queued message ${id}`, ja: `キューの発言 ${id} を書き換える` }),
  remove: (id) => ({ en: `Remove queued message ${id}`, ja: `キューの発言 ${id} を取り除く` }),
  steer: (id) => ({
    en: `Move queued message ${id} into its running turn`,
    ja: `キューの発言 ${id} を走っているターンに入れる`,
  }),
}

const GOAL_TEXTS: { readonly [Change in SessionGoalChange]: Text } = {
  create: {
    en: "Set a goal (it keeps working round after round)",
    ja: "goal を設定する（周回して作業を続ける）",
  },
  edit: { en: "Change its goal", ja: "goal を変える" },
  pause: { en: "Pause its goal", ja: "goal を一時停止する" },
  resume: {
    en: "Resume its goal (it keeps working round after round)",
    ja: "goal を再開する（周回して作業を続ける）",
  },
  complete: { en: "Mark its goal complete", ja: "goal を完了にする" },
  clear: { en: "Clear its goal", ja: "goal を消す" },
}

const MESSAGE: Text = { en: "Message", ja: "送る文" }

function operationOf(action: SessionAction): Text {
  switch (action.kind) {
    case "start":
      return {
        en: `Start a session "${gist(action.title)}"`,
        ja: `セッション「${gist(action.title)}」を始める`,
      }
    case "send":
      return withSubagent(
        action.mode === "steer"
          ? { en: "Send a message into its running turn", ja: "走っているターンにメッセージを送る" }
          : { en: "Send a message", ja: "メッセージを送る" },
        action.subagent,
      )
    case "read":
      return withSubagent({ en: "Read it", ja: "読む" }, action.subagent)
    case "answer":
      return {
        en: `Answer its question ${plain(action.interactionId)}`,
        ja: `質問 ${plain(action.interactionId)} に答える`,
      }
    case "stop":
      return withSubagent(
        {
          en: "Stop its running turn (what it is doing stops)",
          ja: "走っているターンを止める（作業は止まる）",
        },
        action.subagent,
      )
    case "fetch":
      return withSubagent(
        {
          en: `Save its file ${plain(action.attachmentId)} into the bot's workspace`,
          ja: `ファイル ${plain(action.attachmentId)} をボットのワークスペースに保存する`,
        },
        action.subagent,
      )
    case "release":
      return { en: "Stop managing it", ja: "管理をやめる" }
    case "fast-mode":
      return action.enabled
        ? { en: "Turn on fast mode", ja: "fast mode をオンにする" }
        : { en: "Turn off fast mode", ja: "fast mode をオフにする" }
    case "queue":
      return QUEUE_TEXTS[action.change](plain(action.itemId))
    case "continue":
      return { en: "Continue its failed turn", ja: "失敗したターンを続ける" }
    case "archive":
      return {
        en: "Archive it (what it runs stops)",
        ja: "アーカイブする（走っている作業は止まる）",
      }
    case "unarchive":
      return { en: "Bring it back from the archive", ja: "アーカイブから戻す" }
    case "fork":
      return {
        en: `Fork it into a new session "${gist(action.title)}"`,
        ja: `新しいセッション「${gist(action.title)}」に fork する`,
      }
    case "rename":
      return {
        en: `Rename it to "${gist(action.title)}"`,
        ja: `題を「${gist(action.title)}」に変える`,
      }
    case "goal":
      return GOAL_TEXTS[action.change]
    case "command":
      return { en: `Run ${gist(action.line)}`, ja: `${gist(action.line)} を実行する` }
  }
}

function linesOf(action: SessionAction): readonly DetailLine[] {
  switch (action.kind) {
    case "start":
      return [
        { label: { en: "Instruction", ja: "指示" }, value: gist(action.instruction) },
        ...(action.fastMode === true
          ? [
              {
                label: { en: "Fast mode", ja: "fast mode" },
                value: { en: "On", ja: "オン" },
              },
            ]
          : []),
      ]
    case "send":
      return [{ label: MESSAGE, value: gist(action.message) }]
    case "queue":
      return action.message === undefined ? [] : [{ label: MESSAGE, value: gist(action.message) }]
    case "fork":
      return action.atMessage === undefined
        ? []
        : [
            {
              label: { en: "Copied up to message", ja: "写す範囲（この発言まで）" },
              value: plain(action.atMessage),
            },
          ]
    case "goal":
      return [
        ...(action.objective === undefined
          ? []
          : [{ label: { en: "Goal", ja: "目的" }, value: gist(action.objective) }]),
        ...(action.maxRounds === undefined
          ? []
          : [{ label: { en: "Most rounds", ja: "周回の上限" }, value: String(action.maxRounds) }]),
      ]
    case "read":
    case "answer":
    case "stop":
    case "fetch":
    case "release":
    case "fast-mode":
    case "continue":
    case "archive":
    case "unarchive":
    case "rename":
    case "command":
      return []
  }
}

const NOTICE_NAMES = {
  event: { en: "Connector event", ja: "コネクタのイベント" },
  heartbeat: { en: "Heartbeat", ja: "ハートビート" },
  space: { en: "Space", ja: "Space" },
  peer: { en: "Peer bot", ja: "peer のボット" },
} as const satisfies Record<string, Text>

function outsiderText(outsider: TurnOutsider): Text {
  switch (outsider.kind) {
    case "channel":
      return {
        en: `Chat channel: ${plain(outsider.from)}`,
        ja: `チャネル: ${plain(outsider.from)}`,
      }
    case "notice": {
      const name = NOTICE_NAMES[outsider.notice]
      return outsider.summary === undefined
        ? name
        : {
            en: `${name.en}: ${gist(outsider.summary)}`,
            ja: `${name.ja}: ${gist(outsider.summary)}`,
          }
    }
    case "peer-relay":
      return { en: "A peer bot's request", ja: "peer のボットの依頼" }
    case "person":
      return {
        en: `Someone else in DSH (${plain(outsider.principal)})`,
        ja: `DSH のほかの利用者（${plain(outsider.principal)}）`,
      }
  }
}

export interface WorkspaceCardInput {
  readonly bot: string
  readonly workspace: string
  readonly session?: { readonly sessionId: string; readonly label?: string }
  readonly action: SessionAction
  readonly outsiders: readonly TurnOutsider[]
}

export function workspaceCard(input: WorkspaceCardInput): {
  readonly question: BotChannelText
  readonly detail: BotChannelText
} {
  const operation = operationOf(input.action)
  const lines = linesOf(input.action)
  const outsiders = [
    ...new Map(input.outsiders.map(outsiderText).map((text) => [text.en, text])).values(),
  ]
  const { session } = input
  const detailValue = (value: Text | string, language: "en" | "ja") =>
    typeof value === "string" ? value : value[language]
  const detail = (language: "en" | "ja") => {
    const sessionLine =
      session === undefined
        ? []
        : language === "en"
          ? [
              `- **Session**: ${session.label === undefined ? "" : `"${gist(session.label)}" `}(${plain(session.sessionId)})`,
            ]
          : [
              `- **セッション**: ${session.label === undefined ? "" : `「${gist(session.label)}」`}（${plain(session.sessionId)}）`,
            ]
    return [
      `- **${language === "en" ? "Operation" : "操作"}**: ${operation[language]}`,
      ...sessionLine,
      ...lines.map((line) => `- **${line.label[language]}**: ${detailValue(line.value, language)}`),
      "",
      language === "en"
        ? "**This turn took in messages not from you:**"
        : "**このターンに入った、オーナー以外の入力:**",
      ...outsiders.map((text) => `- ${text[language]}`),
    ].join("\n")
  }
  return {
    question: {
      en: `${input.bot} wants to use a session in Workspace "${input.workspace}"`,
      ja: `${input.bot} が Workspace「${input.workspace}」のセッションを操作しようとしています`,
    },
    detail: { en: detail("en"), ja: detail("ja") },
  }
}
