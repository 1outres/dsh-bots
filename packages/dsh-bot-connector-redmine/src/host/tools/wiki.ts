import type { BotConnectorToolDefinition } from "@1outres/dsh-bot-core"
import { oneLine } from "@1outres/dsh-bot-mail"
import { z } from "zod"
import { accessOf, type RedmineRun } from "../access"
import {
  newWikiFacts,
  type WikiFacts,
  WikiFactsSchema,
  wikiFactFields,
  wikiFactsOf,
} from "../model/facts"
import { mentionFields } from "../model/mentions"
import { approvedSnapshot, shownSnapshot, snapshotOf } from "../model/snapshot"
import { wikiTitle } from "../model/wiki-title"
import type { RedmineProject } from "../redmine/answers"
import type { WikiWrite } from "../redmine/client"
import { RedmineError } from "../redmine/failure"
import { tool } from "./kit"

interface AttachmentArgument {
  readonly token: string
  readonly filename: string
  readonly content_type?: string
  readonly description?: string
}

const EMAIL_NOTE = "Redmine may email the project members and watchers"

const attachmentParameter = {
  type: "array",
  items: {
    type: "object",
    properties: {
      token: { type: "string", required: true, description: "The token of redmine_upload_file." },
      filename: { type: "string", required: true, description: "The file name Redmine shows." },
      content_type: { type: "string", description: "The media type." },
      description: { type: "string", description: "A short text about the file." },
    },
    additionalProperties: false,
  },
} as const

const WikiSnapshotSchema = z.object({ page: WikiFactsSchema })

const DeleteWikiSnapshotSchema = z.object({
  page: WikiFactsSchema,
  children: z.number().int(),
})

const attachmentFields = (attachments: readonly AttachmentArgument[] | undefined) =>
  attachments === undefined || attachments.length === 0
    ? []
    : [
        {
          label: "Attachments",
          value: attachments.map((attachment) => oneLine(attachment.filename)).join(", "),
        },
      ]

function uploadsOf(attachments: readonly AttachmentArgument[] | undefined) {
  if (attachments === undefined) return undefined
  return attachments.map((attachment) => ({
    token: attachment.token,
    filename: attachment.filename,
    ...(attachment.content_type === undefined ? {} : { contentType: attachment.content_type }),
    ...(attachment.description === undefined ? {} : { description: attachment.description }),
  }))
}

async function currentPage(
  run: RedmineRun,
  project: RedmineProject,
  title: string,
): Promise<WikiFacts | undefined> {
  try {
    const page = await accessOf(run).client.wikiPage(project.identifier, title, run.signal)
    return wikiFactsOf(accessOf(run).server, project, page)
  } catch (error) {
    if (error instanceof RedmineError && error.failure.kind === "not-found") return undefined
    throw error
  }
}

async function childPagesOf(
  run: RedmineRun,
  project: RedmineProject,
  title: string,
): Promise<number> {
  const pages = await accessOf(run).client.wikiPages(project.identifier, run.signal)
  return pages.filter((entry) => entry.parent?.title === title).length
}

async function baseVersionOf(
  run: RedmineRun,
  project: RedmineProject,
  title: string,
  shown: WikiFacts | undefined,
): Promise<number | undefined> {
  const page = shown ?? (await currentPage(run, project, title))
  return page?.version ?? undefined
}

function pageResult(verb: string, project: RedmineProject, facts: WikiFacts) {
  return {
    text: `${verb} wiki page ${oneLine(facts.title)} (version ${facts.version === null ? "new" : facts.version}) in ${oneLine(project.name)}: ${facts.url}`,
    data: {
      page: {
        project: { id: project.id, name: project.name },
        title: facts.title,
        version: facts.version,
        url: facts.url,
        parent: facts.parentTitle,
        updatedOn: facts.updatedOn,
      },
    },
  }
}

export function wikiTools(): BotConnectorToolDefinition<RedmineRun>[] {
  return [
    tool({
      name: "write_wiki_page",
      description: `Create or change a Redmine wiki page. Asks the user first. When the page already exists, the write fails if someone changed it while the card waited. Follow the style of the page you read. ${EMAIL_NOTE}.`,
      parameters: {
        project: {
          type: "string",
          required: true,
          description: "The project's id or identifier.",
        },
        title: { type: "string", required: true, description: "The page's title." },
        text: { type: "string", required: true, description: "The page's text." },
        comments: { type: "string", description: "A note about the change." },
        parent_title: {
          type: "string",
          description: "The title of the parent page, for a new page.",
        },
        attachments: attachmentParameter,
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const title = wikiTitle(args.title)
        const project = await accessOf(run).client.project(args.project, run.signal)
        const facts = await currentPage(run, project, title)
        return {
          page: facts ?? newWikiFacts(accessOf(run).server, project, title),
        }
      },
      preview: (args, snapshot) => {
        const shown = snapshotOf(WikiSnapshotSchema, snapshot)
        return {
          title: "Write this Redmine wiki page?",
          fields: [
            ...wikiFactFields(shown.page),
            ...attachmentFields(args.attachments),
            ...mentionFields(args.text),
            { label: "Emails", value: EMAIL_NOTE },
          ],
          body: args.text,
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(WikiSnapshotSchema, run)
        const title = wikiTitle(args.title)
        const project = await accessOf(run).client.project(args.project, run.signal)
        const now = await currentPage(run, project, title)
        if (shown.page.version === null) {
          return now === undefined
            ? { proceed: true }
            : {
                proceed: false,
                reason: "someone made this wiki page while it waited; read it again",
              }
        }
        if (now === undefined) {
          return {
            proceed: false,
            reason: "someone deleted this wiki page while it waited; read it again",
          }
        }
        return now.version === shown.page.version
          ? { proceed: true }
          : {
              proceed: false,
              reason: `the wiki page changed since it was shown for approval (version ${shown.page.version}, now ${now.version}); read it again`,
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const title = wikiTitle(args.title)
        const project = await access.client.project(args.project, run.signal)
        const shown = approvedSnapshot(WikiSnapshotSchema, run)
        const version = await baseVersionOf(run, project, title, shown?.page)
        const page: WikiWrite = {
          text: args.text,
          ...(args.comments === undefined ? {} : { comments: args.comments }),
          ...(args.parent_title === undefined ? {} : { parentTitle: args.parent_title }),
          ...(version === undefined ? {} : { version }),
          ...(args.attachments === undefined ? {} : { uploads: uploadsOf(args.attachments) }),
        }
        const created = await access.client.writeWikiPage(
          project.identifier,
          title,
          page,
          run.signal,
        )
        const written =
          created ?? (await access.client.wikiPage(project.identifier, title, run.signal))
        return pageResult("Wrote", project, wikiFactsOf(access.server, project, written))
      },
    }),
    tool({
      name: "delete_wiki_page",
      description:
        "Delete a Redmine wiki page. Asks the user first. Redmine keeps its child pages and gives them no parent. The delete fails if someone changed the page while the card waited.",
      parameters: {
        project: {
          type: "string",
          required: true,
          description: "The project's id or identifier.",
        },
        title: { type: "string", required: true, description: "The page's title." },
      },
      permission: "ask",
      snapshot: async (args, run) => {
        const access = accessOf(run)
        const title = wikiTitle(args.title)
        const project = await access.client.project(args.project, run.signal)
        const page = await access.client.wikiPage(project.identifier, title, run.signal)
        return {
          page: wikiFactsOf(access.server, project, page),
          children: await childPagesOf(run, project, title),
        }
      },
      preview: (_args, snapshot) => {
        const shown = snapshotOf(DeleteWikiSnapshotSchema, snapshot)
        return {
          title: "Delete this Redmine wiki page?",
          fields: [
            ...wikiFactFields(shown.page),
            { label: "Child pages (kept without a parent)", value: String(shown.children) },
          ],
        }
      },
      async recheck(args, run) {
        const shown = shownSnapshot(DeleteWikiSnapshotSchema, run)
        const access = accessOf(run)
        const title = wikiTitle(args.title)
        const project = await access.client.project(args.project, run.signal)
        const page = await access.client.wikiPage(project.identifier, title, run.signal)
        if (page.version !== shown.page.version) {
          return {
            proceed: false,
            reason: `the wiki page changed since it was shown for approval (version ${shown.page.version}, now ${page.version}); read it again`,
          }
        }
        const children = await childPagesOf(run, project, title)
        return children === shown.children
          ? { proceed: true }
          : {
              proceed: false,
              reason: `the child pages changed since it was shown for approval (${shown.children}, now ${children}); read it again`,
            }
      },
      async execute(args, run) {
        const access = accessOf(run)
        const title = wikiTitle(args.title)
        const project = await access.client.project(args.project, run.signal)
        const page = await access.client.wikiPage(project.identifier, title, run.signal)
        const facts = wikiFactsOf(access.server, project, page)
        await access.client.deleteWikiPage(project.identifier, title, run.signal)
        return pageResult("Deleted", project, facts)
      },
    }),
  ]
}
