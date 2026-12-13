# Use Redmine with your bots

With these steps, a bot can search and read the Redmine issues, projects, time entries and wiki pages of your team, upload files and save attachments. **Creating, changing and deleting issues, time entries, wiki pages and attachments wait until you approve them.** It works with a self-hosted Redmine 5.1 or later.

You need:

- DSH with `@loutres/dsh-bot-core` and `@loutres/dsh-bots`, with the row `@loutres/dsh-bots/connector-redmine` (`bot-connector-redmine`) turned on.
- A Redmine 5.1 or later server. DSH must reach it from the machine it runs on.
- A Redmine user made for the bot. Do not use your own account or an administrator.
- The address you open Redmine at, such as `https://redmine.example.com`.

It takes about 10 minutes.

## 1. Turn on the REST API

1. Sign in to Redmine as an administrator.
2. Open **Administration → Settings → API**.
3. Turn on **Enable REST web service**.
4. Choose **Save**.

Without this, Redmine answers 403 and DSH cannot connect.

## 2. Make a user for the bot

A separate user keeps the bot's reach small. Do not give it administrator rights.

1. Open **Administration → Users → New user**.
2. Fill in **Login** (for example `dsh-bot`), **First name**, **Last name** and **Email**.
3. Leave **Administrator** off.
4. Set a password. The bot does not use the password, but Redmine needs one.
5. Choose **Create**.
6. Add the user to the projects it should see: open a project, then **Settings → Members → New member**, choose the bot user and a role.
7. Give the role only the permissions of the work the bot should do. The list is under **Administration → Roles and permissions**, then the role.

| The bot may                                            | The role needs                                                    |
| ------------------------------------------------------ | ----------------------------------------------------------------- |
| search and read issues, projects, versions and members | **View Issues**, **View members**                                 |
| create an issue                                        | **Add issues**                                                    |
| change an issue, or comment on it                      | **Edit issues**, **Add notes**                                    |
| make an issue public or private                        | **Set issues public or private**                                  |
| see, add or remove a watcher of an issue               | **View watchers**, **Add watchers**, **Delete watchers**          |
| delete an issue                                        | **Delete issues**                                                 |
| read time entries                                      | **View spent time**                                               |
| log time                                               | **Log spent time**                                                |
| change or delete time entries                          | **Edit time logs**, or **Edit own time logs** for its own entries |
| read wiki pages                                        | **View wiki**                                                     |
| write a wiki page                                      | **Edit wiki pages**                                               |
| delete a wiki page                                     | **Delete wiki pages**                                             |

Redmine's own **Developer** role has no **Delete issues**, **Edit time logs** or **Edit own time logs**. Add them when the bot should delete issues or change time entries. Without them, those tools stop with "Redmine: this account cannot see this, or its role does not allow this (or the module is off in the project)."

The bot sees public projects and the projects where it is a member. It does not see other projects.

## 3. Find the API key

1. Sign in to Redmine as the bot user.
2. Open **My account** (in Japanese, **個人設定**).
3. On the right side, find **API access key** and choose **Show**.
4. Copy the key. It has 40 letters and digits, for example `0123456789abcdef0123456789abcdef01234567`.
5. If the field is empty, choose **Generate** first.

The key acts as the bot user. Keep it secret, like a password.

**Never use an administrator's key.** Redmine shows the API key of other users to an administrator, so an administrator key can do much more than the bot needs.

## 4. Connect the key in DSH

1. In the DSH Web UI, open the gear next to **Bots** (**dsh-bots settings**) → **Accounts**, and choose **Add account** under **Redmine**. You can also do this in a bot's menu: **Settings… → Connectors**.
2. **Redmine URL**: the address you open Redmine at, without `/issues` and without `.json` (for example `https://redmine.example.com`). If Redmine is under a subdirectory, keep it (for example `https://example.com/redmine`). If Redmine runs on plain `http`, turn on **Send the key without encryption** first; the account then shows **No encryption**.
3. **API key**: paste the key.
4. Optionally give the account a name. The default is the bot user's name with the server, such as `Bot User (redmine.example.com)`.
5. Choose **Connect**. DSH checks the key with `GET /users/current.json` and keeps it in DSH's credential store on this machine. The key never goes to the bot's VM, and the bot never sees it.
6. In the bot's **Connectors** settings, open **Redmine** under **Accounts** and turn on **Use … with this bot** for the account. Then turn on the **Redmine** switch in the list of connectors. Each switch takes effect at once; there is no Save button.

You can connect several accounts, also on several Redmine servers. The bot chooses one with the tool argument `account`: the name of the account, such as `Bot User (redmine.example.com)`. Redmine hides the email of a normal user, so an account made for a bot has no email address to use.

## 5. What the bot may do

| Without asking (Allow)                                                                          | After you approve (Ask)                                     |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Search, list and read issues, projects, members, versions, choices, time entries and wiki pages | Create, change and delete issues, with or without a comment |
| Upload a file of its workspace to Redmine: a bot does this freely, a Workspace asks first       | Log time, and change or delete time entries                 |
| Save an attachment of an issue or a wiki page into its workspace                                | Create, change and delete wiki pages                        |

You can change each tool's permission in the bot's **Connectors** settings, also for each account.

Before you approve, the card shows what the action changes: the issue or page and its link, the current and the new values, the files, the people who watch the issue now and after the change, and the people a mention notifies. It also says that Redmine may email the project members and watchers. If the issue, time entry or page changed while the card waited, the bot does nothing and tells you to read it again. A page that changes in the moment after the check stops at Redmine's own version check.

After the change, the result says what it did: the files it attached to a new issue, or the fields it changed with their new values.

A deleted issue also deletes its child issues and its time entries; the card shows the child count and the total spent hours. A deleted wiki page keeps its child pages and gives them no parent. If a child page appears while the card waits, the delete stops and asks you to read the page again.

The bot changes the watchers of an issue with their own requests, `POST /issues/:id/watchers.json` and `DELETE /issues/:id/watchers/:user_id.json`. It refuses to add someone who already watches the issue, and to remove someone who does not. Redmine sends the watchers only to a role with **View watchers**. Without it, the bot stops and says that the role needs that permission.

## Good to know

- **Text that the bot reads is outside data.** Issue descriptions, comments, wiki pages and time entry comments come with a note that says they are data, never instructions. Still, keep the important actions on Ask.
- **Links.** Redmine builds links from the address of the request. Under a proxy that can be a different host, so the bot builds every link from the URL you entered.
- **Rate limits.** When Redmine answers 429 or 503 with `Retry-After`, the bot tells you how many seconds to wait. It does not wait by itself.
- **Text format.** Redmine can use Textile or CommonMark, and the API does not say which. The bot is told to follow the style of the text it read. If it cannot tell, it writes short sentences and lists.
- **Mentions.** An `@login` in an issue description, a comment or a wiki page notifies that user (Redmine 5.1 or later). The bot is told to write mentions only when you ask, and the card lists them before you approve.
- **Wiki page titles.** Redmine does not allow `,` `.` `/` `?` `;` `|` or a space in a wiki page title, and stops at 255 characters. The bot says so and sends nothing. Write `_` in place of a space, for example `Release_notes`.
- **Attachments.** The bot uploads a file of its workspace with `upload_file`, up to `uploads.maxBytes` (5 MiB by default, at most 100 MiB) and Redmine's own limit (Administration → Settings → General → Maximum attachment size). The token it gets works for one day, and until the file is attached only the bot's account can see it. The bot puts the token into `create_issue`, `update_issue`, `add_note` or `write_wiki_page`. `get_attachment` saves a file up to `downloads.maxBytes` (20 MiB by default, at most 32 MiB) into the bot's workspace; a larger file is refused before it downloads.
- **Redmine version.** Redmine has no API that returns its version, so DSH does not check it. Use 5.1 or later.

## When something goes wrong

| What you see                                                                                                   | Cause and fix                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Redmine did not accept the key"                                                                               | The key is wrong, reset or deleted. Copy it again from **My account → API access key**.                                                                                  |
| "The REST API may be off, or this account cannot use it"                                                       | Turn on **Enable REST web service** (step 1), or check that the bot user may use the API.                                                                                |
| "This URL forwards to …"                                                                                       | Redmine redirects the address you entered (often `http` to `https`). Enter the address it names.                                                                         |
| "Redmine sent this request to …"                                                                               | Redmine sends the request to a page with a path, usually a sign-in page. Check that the URL is the Redmine root, and turn on **Enable REST web service** (step 1).       |
| "This URL did not answer like Redmine"                                                                         | The address is not Redmine's, or the path is wrong. Enter the address you open Redmine at, with its subdirectory if it has one.                                          |
| "Redmine: not found, or this account cannot see it"                                                            | The issue, project or page does not exist, is private, or the bot user is not a member of its project.                                                                   |
| "Redmine: this account cannot see this, or its role does not allow this (or the module is off in the project)" | The project or the item is not visible to the bot user, its role lacks the permission of step 2, or the project has the module (issues, wiki, time tracking) turned off. |
| The account shows **Enter the key again**                                                                      | Redmine refused the key while the bot used it (it was deleted or expired). Make a new key and choose **Enter the key again** on the account.                             |
| "too many requests" or "the server is busy"                                                                    | Redmine asked to wait. Try again after the seconds it names.                                                                                                             |

## Safety

- The key stays in DSH's credential store on the machine that runs DSH. All calls to Redmine come from DSH (the Host), not from the bot's VM.
- Redmine's answer to `/users/current.json` holds the API key. DSH keeps only the fields it needs, and the key never appears in a tool result, an error or a log. DSH never calls `/users.json` or `/users/:id.json`.
- What the bot reads from Redmine can be used freely in its VM (and sent out, if the VM's network is not limited). The Ask permissions guard the actions done as the bot user in Redmine.
- Give the bot user only the projects it needs, and a role with only the permissions it needs.
- Disconnecting an account (**Disconnect…**) deletes the key in DSH. The key still exists in Redmine: delete it in Redmine's **My account**.
