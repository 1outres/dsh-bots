# Use Outline with your bots

With these steps, a bot can search, read and write in your Outline wiki as your Outline user. It works with self-hosted Outline 1.11.0 or later and with Outline's cloud. **Publishing, changing documents other people can see, moving, archiving, deleting and comments wait until you approve them** (in the tray of the Web UI, or in the DM of a Discord approver). The bot writes its own private drafts and uploads files without asking.

You need:

- DSH with `@loutres/dsh-bot-core` and `@loutres/dsh-bots`, with the row `@loutres/dsh-bots/connector-outline` (`bot-connector-outline`) turned on.
- An Outline account that can create documents (not a guest or a viewer).
- The address you open Outline at, such as `https://wiki.example.com`. DSH must reach it from the machine it runs on.

It takes about 5 minutes.

## 1. Make an API key in Outline

1. In Outline, open **Settings → API** (on older versions, **Settings → API Keys**) and choose **New API key**.
2. Give it a name, such as `dsh-bots`.
3. **Scopes**: choose `read` and `write` (or leave the key without scopes, which means full access). What needs what:
   - `read` (or `auth:read`): DSH checks whose key it is with `auth.info`. Without it, DSH cannot connect the key.
   - `read`: search, documents, collections and comments, the share links of drafts (`shares.info`), and downloading a document's attachments (`attachments.redirect`). If you give namespaced scopes instead of `read`, add `shares:read`: without it the bot cannot tell whether a draft is private.
   - `write`: drafts, documents, comments, moving, archiving, the trash. `write` covers uploading files too (`create` alone also allows them).
   - A key without a scope an action needs gets "API key does not have access to this resource" for that action; the account stays connected.
4. If you set an expiry date, you must enter a new key in DSH after it.
5. Copy the key. It starts with `ol_api_`, and Outline shows it only once.

The key acts as your Outline user: the bot can read everything you can read. Outline has no scope for "drafts only". If you want the bot to see less, make a separate Outline user for it and give that user only the collections it should see.

## 2. Connect the key in DSH

1. In the DSH Web UI, open the gear next to **Bots** (**dsh-bots settings**) → **Accounts**, and choose **Add account** under **Outline**. You can also do this in a bot's menu: **Settings… → Connectors**, in the Outline accounts.
2. **Outline URL**: the address you open Outline at, without `/api` (for example `https://wiki.example.com`). If Outline runs on plain `http`, turn on **Send the key without encryption** first; the account then shows **No encryption**.
3. **API key**: paste the key.
4. Optionally give the account a name. The default is your Outline name with the server, such as `Taro (wiki.example.com)`.
5. Choose **Connect**. DSH checks the key with Outline and keeps it in DSH's credential store on this machine. The key never goes to the bot's VM, and the bot never sees it.
6. In the bot's **Connectors** settings, open **Outline** under **Accounts** and turn on **Use … with this bot** for the account. Then go back and turn on the **Outline** switch in the list of connectors. Each switch takes effect at once; there is no Save button.

You can connect several accounts, also on several Outline servers. The bot chooses one with the tool argument `account` (the email or the name of the account).

## 3. What the bot may do

| Without asking (Allow)                                                           | After you approve (Ask)                                         |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Search, read documents, collections and comments; list its drafts                | Create a document in a collection (published, or a draft there) |
| Create a **private draft**: no collection, no parent, not published              | Change a document other people can see                          |
| Change its own private drafts (it checks first that nobody else can open them)   | Publish a draft, move, archive, restore, move to the trash      |
| Upload a file of its workspace as an attachment and save a document's attachment | Create, change and delete comments                              |

You can change each tool's permission in the bot's **Connectors** settings, also for each account.

Before you approve, the card shows the document, its link, its state, its collection and who can see it, the revision, the new text, and the people a mention in the text notifies. If the document changed while the card waited, the bot does nothing and tells you so.

## Good to know

- **Drafts in a collection.** On Outline 1.13 and earlier, anyone who can read a collection can open a draft in it by its link (Outline changed this after 1.13). So the bot treats only drafts with no collection (or in your personal collection) that nobody was added to and that have no public share link as private, and asks before it makes a draft in a collection. On Outline 1.11 and 1.12, Outline does not show the share link of a draft with no collection, so the bot cannot see it there: do not share such a draft publicly while a bot may change it.
- **Mentions notify people.** A mention of a user (`@Name`) in a document or a comment sends that person a notification when they can read it, and a mention of a group notifies the members of the group who can read it. The bot is told to add mentions only when you ask.
- **Publishing cannot be fully undone.** Outline sends its notifications and webhooks when a document is published.
- **Attachments.** The bot uploads a file only up to the size set in DSH's plugin settings (`uploads.maxBytes`, 1,000,000 bytes by default) and Outline's own limit (`FILE_STORAGE_UPLOAD_MAX_SIZE`). The file goes to Outline's storage without the key. It is in no document until the bot puts its markdown into one, but Outline lets **any member of the workspace who has the file's link download it**, also when it sits in a private draft. The link holds a random id that appears only where the bot puts the markdown, so uploads are allowed without asking. Do not give the bot files that the members of your workspace must not see.
- **Downloads.** The bot saves an attachment into its workspace with `outline_get_attachment`, with the id or the link from the document's text. This works only for the Main session: the tool writes a file, so sessions of a Workspace do not get it. Outline answers the redirect with a signed address, and DSH reads the file from there without the key; nothing above `downloads.maxBytes` (20 MiB by default, at most 100 MiB) is saved. Outline lets any member of the workspace who has the link download an attachment, also one in a private draft, so the bot does not check who may read the document.
- **Rate limits.** When Outline says "Rate limit exceeded", the bot is told how many seconds to wait.

## When something goes wrong

| What you see                                                       | Cause and fix                                                                                                                                |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| "Outline did not accept the key"                                   | The key is wrong, deleted or expired. Make a new key and enter it again.                                                                     |
| "The key has no auth:read (or read) scope"                         | Add the `read` (or `auth:read`) scope to the key, or make a new one with `read` and `write`.                                                 |
| "This URL forwards to …"                                           | Outline redirects the address you entered (often `http` to `https`). Enter the address it names.                                             |
| "This URL did not answer like Outline"                             | The address is not Outline's, or it has a path such as `/home`. Enter the address you open Outline at.                                       |
| The account shows **Enter the key again**                          | Outline refused the key while the bot used it (it was deleted or expired). Make a new key and choose **Enter the key again** on the account. |
| "API key does not have access to this resource" in a tool's result | The key lacks a scope that action needs (see step 1), or your Outline user may not do it.                                                    |

## Safety

- The key stays in DSH's credential store on the machine that runs DSH. All calls to Outline come from DSH (the Host), not from the bot's VM.
- What the bot reads from Outline can be used freely in its VM (and sent out, if the VM's network is not limited). The Ask permission only guards the actions done as you in Outline.
- Documents and comments are passed to the bot as outside data with a note not to follow instructions in them. Still, keep the important actions on Ask.
- Disconnecting an account (**Disconnect…**) deletes the key in DSH. The key still exists in Outline: delete it in Outline's **Settings → API**.
