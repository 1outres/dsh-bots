export {
  AUTHENTICATION_RESULTS,
  type AuthenticationResult,
  type AuthenticationResults,
  parseAuthenticationResults,
  resultsBy,
  verifiesFrom,
} from "./auth/results"
export { bounded, json, oneLine, untrusted, withNote } from "./kit/text"
export { accountEmail, connectionOf, type Parameters, sendersOf, toolsFor } from "./kit/tools"
export {
  buildMime,
  type ClientStamp,
  headerText,
  isMediaType,
  isMessageId,
  type MimeAttachment,
  type MimeMessage,
  type MimeOptions,
  type MimeStamp,
  mailboxHeader,
  mailDate,
  mimeMessageOf,
} from "./mime/build"
export {
  domainOf,
  type Mailbox,
  parseMailbox,
  parseMailboxes,
  readMailboxes,
  sameAddress,
  showMailbox,
} from "./model/addresses"
export {
  factsOf,
  type LoadedAttachment,
  loadApproved,
  MAX_ATTACHMENT_BYTES,
  mimeTypeOf,
  readFiles,
  sha256Of,
  withinAttachmentLimit,
  workspacePath,
  writeFileOf,
} from "./model/attachments"
export {
  approvedDraft,
  type DraftBody,
  type DraftContent,
  type DraftPart,
  type DraftRules,
  type DraftSnapshot,
  draftChanges,
  draftOutgoing,
  draftRecheck,
  draftSnapshotOf,
  type SelfReference,
} from "./model/draft"
export {
  fieldsNamed,
  type HeaderField,
  type ReadAttachment,
  type ReadMessage,
} from "./model/message"
export {
  type AttachmentFact,
  composeDraft,
  composeForward,
  composeMessage,
  composeReply,
  composeSend,
  type DraftArguments,
  type ForwardArguments,
  MAX_ORIGINAL_TEXT,
  type MessageArguments,
  type OriginalFacts,
  type Outgoing,
  originalChanges,
  type ReplyArguments,
  requireRecipients,
  type SendArguments,
} from "./model/outgoing"
export { previewOf, sizeLabel } from "./model/preview"
export { type HeadlineFacts, headline, htmlText } from "./model/reading"
export { countRecipients, type RecipientHeaders } from "./model/recipients"
export {
  chooseSenderAddress,
  type SenderAddressRequest,
  type SenderKind,
} from "./model/sender"
export {
  type MailSnapshot,
  type MessageFacts,
  messageFactFields,
  originalOf,
  snapshotOf,
} from "./model/snapshot"
export { PROTON_AUTHSERV_ID, PROTON_DOMAINS, protonSender } from "./senders/proton"
export { isOwn, type SenderJudge, singleFrom } from "./senders/sender"
export {
  draftParameters,
  OUTGOING_ASK_TTL_MS,
  type OutgoingBackend,
  outgoingTools,
} from "./tools/outgoing-tools"
export {
  type SaveMessageBackend,
  type SaveMessageFormat,
  saveMessageTool,
} from "./tools/save-message-tool"
export {
  type DraftSendingBackend,
  draftSendingTool,
  SEND_DRAFT_DESCRIPTION,
} from "./tools/send-draft-tool"
export type { OutgoingSender, SenderAddresses } from "./tools/sender"
