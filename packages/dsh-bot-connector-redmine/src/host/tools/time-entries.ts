import type { BotConnectorToolDefinition } from "@loutres/dsh-bot-core"
import { oneLine } from "@loutres/dsh-bot-mail"
import { z } from "zod"
import { accessOf, type RedmineRun } from "../access"
import { choiceName } from "../model/choices"
import {
  changeFields,
  type FieldChange,
  type TimeEntryFacts,
  TimeEntryFactsSchema,
  timeEntryFactFields,
  timeEntryFactsOf,
} from "../model/facts"
import { shownSnapshot, snapshotOf } from "../model/snapshot"
import { timeEntryData } from "../model/text"
import type { RedmineTimeEntry } from "../redmine/answers"
import type { NewTimeEntry, TimeEntryWrite } from "../redmine/client"
import { date, dateOf, hours, positive, tool } from "./kit"

const LogSnapshotSchema = z.object({
  issueId: z.number().int().nullable(),
  issueSubject: z.string().nullable(),
  projectName: z.string(),
  spentOn: z.string(),
  hours: z.number(),
  activity: z.string().nullable(),
  comments: z.string(),
})

const EntrySnapshotSchema = z.object({
  entry: TimeEntryFactsSchema,
  changes: z.array(z.object({ label: z.string(), now: z.string(), next: z.string() })),
})

const DeleteEntrySnapshotSchema = z.object({ entry: TimeEntryFactsSchema })

interface TimeEntryWriteArguments {
  readonly issue_id?: number
  readonly project?: string
  readonly spent_on?: string
  readonly hours?: number
  readonly activity_id?: number
  readonly comments?: string
}

interface UpdateArguments extends TimeEntryWriteArguments {
  readonly time_entry_id: number
}

async function entryFactsOf(run: RedmineRun, entry: RedmineTimeEntry): Promise<TimeEntryFacts> {
  const facts = timeEntryFactsOf(entry)
  if (facts.issueId === null) return facts
  const issue = await accessOf(run).client.issue(facts.issueId, run.signal)
  return { ...facts, issueSubject: issue.subject }
}

function entryTarget(facts: TimeEntryFacts): string {
  if (facts.issueId === null) return `project ${oneLine(facts.projectName)}`
  const subject = facts.issueSubject === null ? "" : ` (${oneLine(facts.issueSubject)})`
  return `issue #${facts.issueId}${subject}`
}

const entrySummary = (facts: TimeEntryFacts) =>
  `${facts.hours} hours on ${facts.spentOn} for ${entryTarget(facts)}`

function headerFields(facts: TimeEntryFacts) {
  return [
    { label: "Entry", value: `#${facts.id}` },
    { label: "Project", value: oneLine(facts.projectName) },
    ...(facts.issueId === null
      ? []
      : [
          {
            label: "Issue",
            value: `#${facts.issueId}${facts.issueSubject === null ? "" : ` ${oneLine(facts.issueSubject)}`}`,
          },
        ]),
  ]
}

async function updateChanges(
  run: RedmineRun,
  facts: TimeEntryFacts,
  args: UpdateArguments,
): Promise<FieldChange[]> {
  const changes: FieldChange[] = []
  const add = (label: string, now: string, next: string | null) => {
    if (next !== null && next !== now) changes.push({ label, now, next })
  }
  add(
    "Hours",
    String(facts.hours),
    args.hours === undefined ? null : String(hours(args.hours, "hours")),
  )
  add(
    "Date",
    facts.spentOn,
    args.spent_on === undefined ? null : (date(args.spent_on, "spent_on") ?? null),
  )
  add(
    "Activity",
    facts.activity ?? "",
    args.activity_id === undefined
      ? null
      : await choiceName(run, "activities", positive(args.activity_id, "activity_id")),
  )
  add("Comments", facts.comments, args.comments ?? null)
  add(
    "Issue",
    facts.issueId === null ? "" : `#${facts.issueId}`,
    args.issue_id === undefined ? null : await issueLabel(run, positive(args.issue_id, "issue_id")),
  )
  add(
    "Project",
    facts.projectName,
    args.project === undefined || args.issue_id !== undefined
      ? null
      : oneLine((await accessOf(run).client.project(args.project, run.signal)).name),
  )
  return changes
}

async function issueLabel(run: RedmineRun, id: number): Promise<string> {
  const issue = await accessOf(run).client.issue(id, run.signal)
  return `#${id} ${oneLine(issue.subject)}`
}

function timeEntryWriteOf(args: TimeEntryWriteArguments): TimeEntryWrite {
  return {
    ...(args.issue_id === undefined ? {} : { issue: positive(args.issue_id, "issue_id") }),
    ...(args.project === undefined || args.issue_id !== undefined ? {} : { project: args.project }),
    ...(args.spent_on === undefined ? {} : { spentOn: date(args.spent_on, "spent_on") }),
    ...(args.hours === undefined ? {} : { hours: hours(args.hours, "hours") }),
    ...(args.activity_id === undefined
      ? {}
      : { activity: positive(args.activity_id, "activity_id") }),
    ...(args.comments === undefined ? {} : { comments: args.comments }),
  }
}

export function timeEntryTools(): BotConnectorToolDefinition<RedmineRun>[] {
  return [
    tool({
      name: "log_time",
      description:
        "Log time on a Redmine issue or project. Asks the user first. Redmine may email the people who watch the issue.",
      parameters: {
        issue_id: { type: "integer", description: "The issue to log the time on." },
        project: {
          type: "string",
          description: "The project's id or identifier, when there is no issue.",
        },
        spent_on: { type: "string", required: true, description: "The day (YYYY-MM-DD)." },
        hours: { type: "number", required: true, description: "The hours, above 0." },
        activity_id: { type: "integer", description: "A time entry activity id." },
        comments: { type: "string", description: "A comment about the work." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        if (args.issue_id === undefined && args.project === undefined) {
          throw new Error("give issue_id or project")
        }
        const spentOn = dateOf(args.spent_on, "spent_on")
        const amount = hours(args.hours, "hours")
        const activity =
          args.activity_id === undefined
            ? null
            : await choiceName(run, "activities", positive(args.activity_id, "activity_id"))
        if (args.issue_id !== undefined) {
          const issue = await accessOf(run).client.issue(
            positive(args.issue_id, "issue_id"),
            run.signal,
          )
          return {
            issueId: issue.id,
            issueSubject: issue.subject,
            projectName: issue.project.name,
            spentOn,
            hours: amount,
            activity,
            comments: args.comments ?? "",
          }
        }
        const project = await accessOf(run).client.project(String(args.project), run.signal)
        return {
          issueId: null,
          issueSubject: null,
          projectName: project.name,
          spentOn,
          hours: amount,
          activity,
          comments: args.comments ?? "",
        }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(LogSnapshotSchema, snapshot)
        return {
          title: "Log time in Redmine?",
          fields: [
            ...(shown.issueId === null
              ? [{ label: "Project", value: oneLine(shown.projectName) }]
              : [
                  {
                    label: "Issue",
                    value: `#${shown.issueId}${shown.issueSubject === null ? "" : ` ${oneLine(shown.issueSubject)}`}`,
                  },
                  { label: "Project", value: oneLine(shown.projectName) },
                ]),
            { label: "Date", value: shown.spentOn },
            { label: "Hours", value: String(shown.hours) },
            ...(shown.activity === null
              ? []
              : [{ label: "Activity", value: oneLine(shown.activity) }]),
            ...(shown.comments === ""
              ? []
              : [{ label: "Comments", value: oneLine(shown.comments) }]),
          ],
        }
      },
      async execute(args, run) {
        const entry: NewTimeEntry = {
          ...timeEntryWriteOf(args),
          spentOn: dateOf(args.spent_on, "spent_on"),
          hours: hours(args.hours, "hours"),
        }
        const created = await accessOf(run).client.createTimeEntry(entry, run.signal)
        return {
          text: `Logged ${entrySummary(await entryFactsOf(run, created))}.`,
          data: { timeEntry: timeEntryData(created) },
        }
      },
    }),
    tool({
      name: "update_time_entry",
      description:
        "Change a Redmine time entry. Asks the user first, then changes it only if nobody changed the entry in between.",
      parameters: {
        time_entry_id: { type: "integer", required: true, description: "The time entry's id." },
        issue_id: { type: "integer", description: "Move the entry to this issue." },
        project: { type: "string", description: "Move the entry to this project." },
        spent_on: { type: "string", description: "The new day (YYYY-MM-DD)." },
        hours: { type: "number", description: "The new hours, above 0." },
        activity_id: { type: "integer", description: "A new time entry activity id." },
        comments: { type: "string", description: "New text for the comment." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const access = accessOf(run)
        const entry = await access.client.timeEntry(
          positive(args.time_entry_id, "time_entry_id"),
          run.signal,
        )
        const facts = await entryFactsOf(run, entry)
        const changes = await updateChanges(run, facts, args)
        if (changes.length === 0) {
          throw new Error("give at least one field to change")
        }
        return { entry: facts, changes }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(EntrySnapshotSchema, snapshot)
        return {
          title: "Change this Redmine time entry?",
          fields: [...headerFields(shown.entry), ...changeFields(shown.changes)],
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(EntrySnapshotSchema, run)
        const entry = await accessOf(run).client.timeEntry(
          positive(args.time_entry_id, "time_entry_id"),
          run.signal,
        )
        return entry.updated_on === shown.entry.updatedOn
          ? { proceed: true }
          : {
              proceed: false,
              reason: `the time entry changed since it was shown for approval (updated ${shown.entry.updatedOn}, now ${entry.updated_on}); read it again`,
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const id = positive(args.time_entry_id, "time_entry_id")
        await access.client.updateTimeEntry(id, timeEntryWriteOf(args), run.signal)
        const entry = await access.client.timeEntry(id, run.signal)
        return {
          text: `Changed ${entrySummary(await entryFactsOf(run, entry))}.`,
          data: { timeEntry: timeEntryData(entry) },
        }
      },
    }),
    tool({
      name: "delete_time_entry",
      description:
        "Delete a Redmine time entry. Asks the user first, then deletes it only if nobody changed it in between.",
      parameters: {
        time_entry_id: { type: "integer", required: true, description: "The time entry's id." },
      },
      permission: "ask",
      snapshot: async (args, run) => ({
        entry: await entryFactsOf(
          run,
          await accessOf(run).client.timeEntry(
            positive(args.time_entry_id, "time_entry_id"),
            run.signal,
          ),
        ),
      }),
      preview: (_args, snapshot) => {
        const shown = snapshotOf(DeleteEntrySnapshotSchema, snapshot)
        return {
          title: "Delete this Redmine time entry?",
          fields: timeEntryFactFields(shown.entry),
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(DeleteEntrySnapshotSchema, run)
        const entry = await accessOf(run).client.timeEntry(
          positive(args.time_entry_id, "time_entry_id"),
          run.signal,
        )
        return entry.updated_on === shown.entry.updatedOn
          ? { proceed: true }
          : {
              proceed: false,
              reason: `the time entry changed since it was shown for approval (updated ${shown.entry.updatedOn}, now ${entry.updated_on}); read it again`,
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const id = positive(args.time_entry_id, "time_entry_id")
        const entry = await access.client.timeEntry(id, run.signal)
        const facts = await entryFactsOf(run, entry)
        await access.client.deleteTimeEntry(id, run.signal)
        return {
          text: `Deleted time entry ${entrySummary(facts)}.`,
          data: { timeEntry: timeEntryData(entry) },
        }
      },
    }),
  ]
}
