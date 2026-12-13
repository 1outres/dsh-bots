# @loutres/dsh-bots/connector-redmine

A row of `@loutres/dsh-bots` (row id `bot-connector-redmine`). Paths below are relative to `packages/dsh-bots`: `src/` means `src/connector-redmine/`, `test/` means `test/connector-redmine/`, and the files it ships (`vm/`, `proto/`, `locale/`, `icon.svg`) are in `rows/connector-redmine/`.

Redmine for the bots of DeepSeek Harness: one connector (`redmine`) and the connection provider `redmine` it acts through. Setting it up with a real Redmine: [docs/redmine-connector-setup.md](../../docs/redmine-connector-setup.md). The design: [docs/specs/bot-connector-redmine.md](../../docs/specs/bot-connector-redmine.md).

- **Accounts.** A credential connection of bot-core: the owner enters the Redmine URL and an API key. bot-core keeps the key in DSH's credential store on the Host and sends it as `X-Redmine-API-Key`; this package never sees it. The key is checked with `GET /users/current.json`; the account is the Redmine user id on that server. A 401 marks the account for a new key; a 403 means the REST API is off or the account cannot use it. Redmine 5.1 or later.
- **API.** Every call is `<server>/<path>.json` with the key header. Answers are checked with zod, and only the fields the tools need are kept: a Redmine user's answer holds `api_key`, so raw answers never reach a tool result, an error or a log. The package never calls `/users/:id.json` or `/users.json`. Errors become `Redmine: <message>`; a 422 joins its sentences, a 429 or 503 says how many seconds to wait, a 409 asks to read the page again, and a redirect says to check the server URL.
- **Links.** Every link in a result is built from the connection's server, not from a URL in the answer, because Redmine builds its URLs from the request host (a proxy may change it).

## Tools and default permissions

| Tools                                                                                                                                                    | Default                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| search, list_issues, get_issue, list_projects, get_project, list_members, list_versions, list_choices, list_time_entries, list_wiki_pages, get_wiki_page | Allow                        |
| upload_file                                                                                                                                              | Allow (bot), Ask (workspace) |
| get_attachment                                                                                                                                           | Allow                        |
| create_issue, update_issue, add_note, delete_issue, log_time, update_time_entry, delete_time_entry, write_wiki_page, delete_wiki_page                    | Ask                          |

`get_issue` and `get_wiki_page` cut a long text and give the `offset` of the rest. Lists and search show up to 100 rows (25 by default) and name the offset of the next page. Issue descriptions, comments, wiki text, descriptions of projects and versions, and time entry comments come in the untrusted frame. bot-core adds `redmine_accounts` (Allow).

An Ask tool first reads what it acts on and shows it in a card:

- **Snapshots.** The card holds the issue or page facts, the values that change (the current value and the new one), the files, and the `@login` mentions that Redmine notifies. It says that Redmine may email the project members and watchers.
- **Rechecks.** Before it acts, the tool compares that snapshot with Redmine: an issue or time entry by `updated_on`, a wiki page by `version`, and a new page by its absence. A note checks only the project and the issue's privacy, because a comment keeps its meaning when others change the issue. If something changed, nothing is written and the bot says to read it again.
- **Versions.** `write_wiki_page` sends the version it showed, so a page that changed a moment later stops at Redmine's 409.
- **Deletes.** A deleted issue also deletes its child issues and its time entries; the card shows the child count and the total spent hours. A deleted wiki page keeps its child pages and gives them no parent; the card shows the child count.

## Configuration

| Field                | Default    |                                                                                                  |
| -------------------- | ---------- | ------------------------------------------------------------------------------------------------ |
| `uploads.maxBytes`   | `5242880`  | The largest file `upload_file` reads from a bot's environment (5 MiB; at most 100 MiB).          |
| `downloads.maxBytes` | `20971520` | The largest attachment `get_attachment` saves into a bot's environment (20 MiB; at most 32 MiB). |

`upload_file` sends the file to `POST /uploads.json?filename=…&content_type=…` and returns a token. The token works for one day, and until the file is attached only the account can see it. `create_issue`, `update_issue`, `add_note` and `write_wiki_page` take the token in `attachments` (`[{ token, filename, content_type?, description? }]`) and send it as `uploads`. `get_attachment` reads `/attachments/:id.json` first and refuses a file above `downloads.maxBytes` before it downloads it; it does not save a file that Redmine cut at that limit.

## Fake Redmine

`test/support/fake-redmine.ts` serves Redmine's paths and answer shapes in memory: users, projects, issues with journals, time entries, wiki pages, memberships, versions, trackers, statuses, priorities, activities and categories. It also takes `POST /uploads.json`, `GET /attachments/:id.json`, `GET /attachments/download/:id`, `POST` and `PUT` of issues and time entries, and `PUT` and `DELETE` of wiki pages. It has the `api_key` of every user, can turn the REST API off, and can answer 401, 403, 404, 406, 409, 422, 429, 503, a redirect and a page that is not JSON. The tests run the connector against it through bot-core's own modules.
