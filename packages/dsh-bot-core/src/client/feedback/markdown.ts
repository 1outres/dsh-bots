import type { FeedbackKind, FeedbackModel, FeedbackReportView } from "../../shared/feedback"
import type { WorkingSessionKind } from "../../shared/sessions"

const KINDS: Readonly<Record<FeedbackKind, string>> = {
  bug: "Bug",
  missing: "Missing feature",
  friction: "Friction",
  idea: "Idea",
}

const SESSIONS: Readonly<Record<WorkingSessionKind, string>> = {
  main: "Main",
  web: "Web",
  delegated: "Delegated",
  schedule: "Schedule",
}

const utc = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`

const route = (model: FeedbackModel) => `${model.provider}/${model.model}`

const indented = (text: string) => text.split("\n").join("\n  ")

function seen(report: FeedbackReportView): string {
  return report.occurrences === 1
    ? `once (${utc(report.createdAt)})`
    : `${report.occurrences} times (first ${utc(report.createdAt)}, last ${utc(report.lastAt)})`
}

function section(title: string, body: string): string[] {
  return [`### ${title}`, "", body, ""]
}

export function feedbackMarkdown(report: FeedbackReportView): string {
  const { origin } = report
  const facts = [
    `- dsh-bots: ${origin.version}`,
    `- DSH: ${origin.dshVersion}`,
    `- Model: ${route(origin.model)}`,
    `- Session: ${SESSIONS[origin.sessionKind]}`,
    `- Seen: ${seen(report)}`,
    ...(report.tools.length === 0 ? [] : [`- Tools: ${report.tools.join(", ")}`]),
    ...(report.connectors.length === 0 ? [] : [`- Connectors: ${report.connectors.join(", ")}`]),
  ]
  const later = report.recent.map((entry) => {
    const head = [
      utc(entry.at),
      SESSIONS[entry.sessionKind],
      `dsh-bots ${entry.version}`,
      `DSH ${entry.dshVersion}`,
      route(entry.model),
    ].join(" · ")
    const workaround =
      entry.workaround === undefined ? "" : ` (workaround: ${indented(entry.workaround)})`
    return `- ${head}: ${indented(entry.happened)}${workaround}`
  })
  return [
    `## [${KINDS[report.kind]}] ${report.title}`,
    "",
    ...facts,
    "",
    ...section("What the bot tried", report.tried),
    ...section("What happened", report.happened),
    ...(report.workaround === undefined ? [] : section("Workaround", report.workaround)),
    ...section("What would help", report.wanted),
    ...(later.length === 0 ? [] : ["### Later occurrences", "", ...later, ""]),
  ].join("\n")
}
