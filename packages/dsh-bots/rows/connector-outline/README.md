# @loutres/dsh-bots/connector-outline

A row of `@loutres/dsh-bots` (row id `bot-connector-outline`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-outline/`, `test/` means `test/connector-outline/`, and the files it ships (`vm/`, `proto/`, `locale/`, `icon.svg`) are in `rows/connector-outline/`.

Outline (the wiki) for the bots of DeepSeek Harness: one connector (`outline`) and the connection provider `outline` it acts through. Setting it up with a real Outline: [docs/outline-connector-setup.md](../../docs/outline-connector-setup.md). The design: [docs/specs/bot-connector-outline.md](../../docs/specs/bot-connector-outline.md) chapter 3.

- **Accounts.** A credential connection of bot-core: the owner enters the Outline URL and an API key (Outline: Settings → API, scopes `read` and `write`). bot-core keeps the key in DSH's credential store on the Host and sends it as `Authorization: Bearer`; this package never sees it. The key is checked with `auth.info`; the account is `<team id>:<user id>` on that server. A 401 marks the account for a new key; a 403 is a tool error. Outline 1.11.0 or later.
- **API.** Every call is `POST <server>/api/<method>` with a JSON body and `Accept: application/json`, without `x-api-version` (so documents come as markdown). Answers are checked with zod; Outline's errors become `Outline: <message> (<error>)`, a 429 says how many seconds to wait, a 409 conflict asks to read the document again.
- **Private drafts.** A draft (no `publishedAt`) this account created, with no collection and no parent (or in its personal collection), that nobody was added to (`documents.memberships` and `documents.group_memberships`) and that has no public share link (`shares.info`; Outline 1.11 and 1.12 do not show the link of a draft with no collection, so it cannot be seen there). Outline 1.13 and earlier let the readers of a collection open the drafts in it, so those are not private.
- **Attachments.** `attachments.create` goes through bot-core's port; the file itself goes to the address Outline gives (`/api/files.create` on the server for local storage, the S3 address otherwise, POST form or PUT) without the key. Outline lets any member of the workspace who has an attachment's link download it, also while no document shows it; the link holds a random id that appears only where the bot puts the markdown, so the tool stays Allow.
- **Downloads.** `attachments.redirect` goes through bot-core's port and answers with a 302 to a signed address (the server itself for local storage, S3 otherwise); the file comes from that address without the key. Outline lets any member of the workspace who has the link download an attachment, also in a private draft, and does not check who may read the document, so `get_attachment` stays Allow too. `attachments.list` is not used: it lists only the uploads of the key's owner, not what other people uploaded.

## Tools and default permissions

| Tools                                                                                                                                                                                                                                                                                        | Default     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| search, get_document (markdown in parts, state and revision), list_documents, list_drafts, list_collections, get_collection, list_comments (as plain text)                                                                                                                                   | Allow       |
| create_draft (no collection, no parent, not published; the text is written after the draft is made, so Outline does not fetch the images it links to), update_draft (reads the draft first and refuses anything that is not a private draft)                                                 | Allow       |
| upload_attachment (a file of the bot's environment; returns the markdown). Allow for bots; Ask for Workspaces, where a file may be any Host file                                                                                                                                             | Allow / Ask |
| get_attachment (an attachment of a document, by its id or the `/api/attachments.redirect?id=…` link; saves it into the bot's environment and returns the path, the size and the type). Bots only: a tool that writes a file is not offered to Workspaces                                     | Allow       |
| create_document, update_document (at the revision shown), publish_document, move_document (says when moving into a personal collection publishes a draft), archive_document, restore_document (shows the collection it goes into and who sees it there), delete_document (to the trash only) | Ask         |
| create_comment, update_comment, delete_comment                                                                                                                                                                                                                                               | Ask         |

Every Ask tool keeps a snapshot of what it acts on (title, link, state, collection and who can see it, revision; for comments the comment's text and time) for its preview, which also names the people and groups a mention notifies, and checks it again before it acts. bot-core adds `outline_accounts` (Allow). Not built: share links, adding members, templates, changing collections, permanent deletion, events.

## Configuration

| Field                | Default    |                                                                                                                                                                |
| -------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `uploads.maxBytes`   | `1000000`  | The largest file `upload_attachment` reads from a bot's environment. Outline's own limit (`FILE_STORAGE_UPLOAD_MAX_SIZE`, 1,000,000 by default) still applies. |
| `downloads.maxBytes` | `20971520` | The largest attachment `get_attachment` saves into a bot's environment (20 MiB; at most 100 MiB). An attachment above it is not saved.                         |

## Fake Outline

`test/support/fake-outline.ts` serves Outline's paths and answer shapes in memory (auth.info with scopes, documents, collections, memberships, comments, attachments with local, S3 POST and S3 PUT storage) and can answer 401, 403, 409 and 429. The tests run the connector against it through bot-core's own modules.
