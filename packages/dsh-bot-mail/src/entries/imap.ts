export {
  type MailAccount,
  type MailboxAccess,
  type MailServer,
  MailServerError,
  type MailServerProblem,
  type MailTls,
} from "../access/mailbox"
export {
  cursorOf,
  type InboxCursor,
  MAX_EVENTS,
  type MailEventsOptions,
  mailEvents,
  POLL_INTERVAL_MS,
  receivedKind,
} from "../events/poll"
export type {
  Appended,
  FetchedMessage,
  FolderInfo,
  HeaderMatch,
  ImapSession,
  MailFlag,
  MailSearch,
  OpenedFolder,
} from "../imap/contract"
export { IMAP_CLIENT, openImap, withImap } from "../imap/session"
export { type ParsedMessage, parseMessage } from "../mime/parse"
export { mailSenders } from "../senders/recipients"
export { type Submission, type Submitted, submit } from "../smtp/submit"
export {
  createSentMessages,
  type SentMessages,
  type SentMessagesOptions,
} from "../state/sent-messages"
export type { MailOptions, MailToolsOptions } from "../tools/context"
export { formatMessageId, type MessageRef, parseMessageId } from "../tools/ids"
export {
  type FolderKind,
  type FolderPlace,
  type FolderPolicy,
  type MailService,
  placeOf,
} from "../tools/policy"
export { mailTools } from "../tools/tools"
