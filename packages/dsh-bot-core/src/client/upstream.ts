export const UPSTREAM_DSH_VERSION = "0.3.0-rc.5"

export interface UpstreamFile {
  readonly package: string
  readonly path: string
  readonly sha256: string
  readonly reason: string
  readonly reliedOnBy: string
}

export const UPSTREAM_FILES: readonly UpstreamFile[] = [
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/ConversationMainPanel.tsx",
    sha256: "7ecb198b0737439a3dc2cd18b3abc307be7bcdff0b382c2cffe3e209034b2da9",
    reason: "phase and hero derivation of the main panel",
    reliedOnBy: "shell-phase.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/contract/snapshot.ts",
    sha256: "656d60da599768c5925e33a39ee1803e0ff072fcc03d71e8d9c30d93c69fdbdb",
    reason: "conversationPhase",
    reliedOnBy: "shell-phase.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/ConversationWidthControls.tsx",
    sha256: "465628b5aed9ef50ec1a421783a3ec97854a41131643958fd2f2d86bac10d51f",
    reason: "width handles",
    reliedOnBy: "ShellWidthControls.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/ConversationRoot.module.css",
    sha256: "6cb7ba6f9a2abfd616561708c2a0fdffb07961d81a649e6bd33aef8494350674",
    reason: ".root and width-handle rules",
    reliedOnBy: "styles-shell.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/ConversationContent.tsx",
    sha256: "c08beb968279fc048a24318277cd233ad30a43853d3fa4332cf8a3b247f57c01",
    reason:
      "content Factory markup (data-conversation-scroll, data-composer-seat, data-conversation-variant, hero composer) and its views/widthControls positions; the hero Workspace pick calls the caller's onWorkspaceSelected; conversation.composer.bar rendered under conversation.input.dock with its owner props (disabled, blocked, placeholder), hidden under an elected conversation.composer entry; an embedded occurrence renders the same composer chain and its hidden fallback with conversation.input.dock and conversation.composer.bar",
    reliedOnBy:
      "styles-shell.ts, shell/BotSessionShell.tsx, wiring/main-composer.ts, managed-waits/card.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/DefaultConversationViews.tsx",
    sha256: "69deca4aa7c57fa56d78e58cf0b93ae20d6835f10053938849a92ac913740710",
    reason: "the view area under the conversation.session anchor",
    reliedOnBy: "styles-shell.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/apply.ts",
    sha256: "62b0459d2ebd51a2bb287d4fbe3c8f0b948e7f88b340c4c8f720c7d729af1b3d",
    reason:
      "ConversationRoot registered in main.conversation at the default priority, declaring conversation.header and injecting openWorkspace into the shell; the conversation.content Factory; InputBar registered in the single session-maybe conversation.composer.bar at the default priority",
    reliedOnBy:
      "wiring/shell.ts, shell/BotSessionShell.tsx, dsh/conversation.ts, slot-priority.ts, wiring/main-composer.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/contract/slots.ts",
    sha256: "bb95c382e04e7b0b69d0f0582b1632a5ce41856fd016bbd60251433330fca244",
    reason:
      "main.conversation and conversation.content props (the views position gets the session kit, so useChat; the content input takes onWorkspaceSelected and variant main | embedded); conversation.input.model and conversation.input.permission, the composer's single session-scoped model and permission seats; ComposerBarOwnerProps",
    reliedOnBy:
      "dsh/conversation.ts, main-view/MainConversationView.tsx, shell/BotSessionShell.tsx, wiring/composer-seats.ts, main-input/MainComposer.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/InputBar.tsx",
    sha256: "bc481f0ffd6937ca7e68c53ea3ff331407ba9026ea29d8091d52c0c2c975f327",
    reason:
      "the composer tool row renders the conversation.input.model and conversation.input.permission seats (and nothing in their place when they are empty); the stats dock, ContextMeter and conversation.input.overlay (/ and @ menus) live inside this bar, so replacing the bar removes them; its card markup is what main-input/MainComposer.tsx draws again",
    reliedOnBy: "wiring/composer-seats.ts, main-input/MainComposer.tsx, styles-main-composer.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/InputBar.module.css",
    sha256: "1723c376dbf666295c52ecf144bc2b8abb1642435d60b865b167cf468f7c6eba",
    reason: "the composer card's measures and tokens (card, input, row, add and primary buttons)",
    reliedOnBy: "styles-main-composer.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-model-selection",
    path: "src/client/index.ts",
    sha256: "80f3d6e7f8782d656324adf7379c621bbf0daab18978757b554142f4442a1200",
    reason:
      "the model picker's two entries: the conversation.input.model seat (registered without a priority, so at 0, where a plugin replacing the picker shadows it from below and BOT_SESSION_PRIORITY shadows both) and the /model command contribution",
    reliedOnBy: "wiring/composer-seats.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-permission-presets",
    path: "src/client/index.ts",
    sha256: "e252b62c439db0ae229d241f7135877a507bb60e6e7d80726efafd35aff73d8a",
    reason:
      "the permission selector's two entries: the conversation.input.permission seat (registered without a priority, so at 0, where BOT_SESSION_PRIORITY shadows it) and the /permission command decoration",
    reliedOnBy: "wiring/composer-seats.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/apply.ts",
    sha256: "424e6b3441d6271b0e7bdf88070f41281b4496be2ed2b3c1b3a323dd7cbf681c",
    reason:
      "the Chat view id \"chat\"; file links open fileAddressFor(...) with params.line, carrying the absolute path where known; external links openTab('browser', { params: { url } }) in 'sidebar' mode; ApprovalCommand registered in conversation.approval.detail at the default priority (0)",
    reliedOnBy:
      "shell/BotSessionShell.tsx, sidebar/sweep-run.ts, sidebar/navigation-params.ts, wiring/approval-detail.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/chat/ApprovalCommand.tsx",
    sha256: "8546b11450b7dc3aaa8519d2c451bd02187403d77e6814a61a94b7c31c3d775f",
    reason:
      "commandOf and the lookup of the root call that DSH's approval detail shows (copied, so a call that is not a Workspace connector call looks the same)",
    reliedOnBy: "dsh/approval-command.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/contract/chat-nodes.ts",
    sha256: "5a0d8429fef3145d63f7454496e4f9a91e3353f66c5fa288eb67dee689b16426",
    reason: "the tool-call node's data { root: ToolCallBlock }",
    reliedOnBy: "dsh/approval.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/contract/snapshot.ts",
    sha256: "a4a656f65bc4321bdb424d519a469628be394db6456911a660a03b05a641926d",
    reason:
      "the useChat snapshot: nodes.values() lists the loaded Chat nodes; nodes.turnDataSource and legacy.partial / legacy.runningCalls (the Main view's progress row and streaming reply)",
    reliedOnBy: "dsh/approval.ts, dsh/chat.ts, main-view/use-live-turn.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/contract/records.ts",
    sha256: "012d4168b2fa0b54eb14c748333e5746d325b629ea2bb891fa2d6fe2ada06c89",
    reason:
      "ToolCallBlock: a preparing call, a started call with argsRaw, or a tool-result (isError, error, call, content, meta), each with callId, name and subCalls (the calls made from run_code); PartialAssistant and AssistantBlock",
    reliedOnBy: "dsh/approval.ts, dsh/chat.ts, workspace-connectors/approval-call.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-approval",
    path: "src/client/contract/slots.ts",
    sha256: "44016114ffb1808a0b27a917695b81fcc2a50936306a8565c6913b2e318459ee",
    reason:
      "conversation.approval.detail: a single session-scoped slot whose owner props are { callId }; a single slot renders only its lowest-priority entry and has no select",
    reliedOnBy: "dsh/approval.ts, wiring/approval-detail.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-approval",
    path: "src/client/ApprovalCard.tsx",
    sha256: "fafc60d7eb89dec98d99476b69c6683148ee06b3f0dfbd1fc53b94f17e0cb29a",
    reason:
      "the card renders conversation.approval.detail with the request's callId, only when it has one, inside its code-font .command block under the title",
    reliedOnBy: "workspace-connectors/ApprovalDetail.tsx, styles-approvals.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/chat/MessageItem.tsx",
    sha256: "871298b508acef58bfc4dd873e1481d2313f8a423ee5ceecbaff11433c1bcf78",
    reason:
      "a user row renders the conversation.chat.user.before chain with { source, kind } above its bubble (not for pending or echo rows)",
    reliedOnBy: "message-origin.tsx, wiring/message-origin.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/contract/slots.ts",
    sha256: "eb7ef3c45fdaf0b3de7689aa58451862320c2addd87ddeb970022f86a7e85061",
    reason:
      "conversation.chat.user.before: a session-scoped chain whose select gets UserBeforeOwnerProps { source, kind } and whose match reaches the entry as matched",
    reliedOnBy: "message-origin.tsx, wiring/message-origin.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-subagent",
    path: "src/client/sidebar-chat/index.tsx",
    sha256: "99fca0996a483f6c64d7a9e6ad0af6bd7af1d9606ea15415a0d010ee9c2139e5",
    reason:
      "FixedChatConversationView: the Chat-only views position; SidebarChatTab binds a child SessionProvider around its child slot; ConversationSlotPanel renders conversation.content with variant embedded and a fixed views component",
    reliedOnBy: "shell/BotSessionShell.tsx, managed-waits/card.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-session",
    path: "src/client/index.ts",
    sha256: "9f6e498558b099fe21b25bc842a7256ec6a938ad0441d239bd84af07940ece40",
    reason:
      "uiSession.adapter.current, the main binding; pendingInteractions, the highest-precedence wait of every session, and registerPendingInteraction",
    reliedOnBy:
      "main-session.ts, dsh/session.ts, wiring/managed-waits.ts, managed-waits/waits.ts, managed-waits/portal.tsx",
  },
  {
    package: "@deepseek-ai/dsh-api-session-controller",
    path: "src/client/contract/sessions.ts",
    sha256: "73548703c7a65b06b6e83cdc4955727f0e304f252bec9cb8e62858dd5afc983c",
    reason:
      "ctx.sessions.retain / subagentAddress and SessionTarget, SessionReference and SessionRetainOptions",
    reliedOnBy: "dsh/session.ts, dsh/context.ts, managed-waits/session.ts",
  },
  {
    package: "@deepseek-ai/dsh-api-session-controller",
    path: "src/client/sessions/service.ts",
    sha256: "ce28480a0443fc891057a9ea0709c1f083aa6602356765dd71fd9521d1c5925d",
    reason: "SessionSummary.parentId and the subagent summaries in the session list",
    reliedOnBy: "dsh/context.ts, managed-waits/waits.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-approval",
    path: "src/client/index.ts",
    sha256: "9bcb71f5f05438bfa49f4d3972cc0043ebd4328bb43517a18d142133c6221307",
    reason:
      "the approval is published to uiSession.pendingInteractions and its card elects the conversation.composer seat",
    reliedOnBy: "wiring/managed-waits.ts, managed-waits/portal.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-workspace",
    path: "src/client/navigation.ts",
    sha256: "7e7991e573ffc8d118ec5837d3766a45ae8aba96185f182ad857e569638b5eea",
    reason:
      "the saved selection is restored only once the session and Workspace lists are ready (watchNavigation), synchronously for a non-blank or Workspace-less session",
    reliedOnBy: "main-session.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-connection",
    path: "src/client/index.ts",
    sha256: "035580123a3628417f08b5babb69394bff5a66798fdb912439ef783ecf66f313",
    reason:
      "ctx.connection.generation: undefined while reconnecting, a new value once re-established",
    reliedOnBy: "dsh/connection.ts, store.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-renderer",
    path: "src/client/bindings.tsx",
    sha256: "3a24151330d4890aadce7a2e44fecfe4799a75a7316246907f312e4d314ed173",
    reason: "ScopeProvider binds the session scope from adapter.current",
    reliedOnBy: "main-session.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-renderer",
    path: "src/client/scoped-slots.tsx",
    sha256: "b82401e1596e527daaf0c95738d0fc961a89f14316e64dde3de0c650dd5fe8bf",
    reason:
      "renderSlot child authorization, [data-slot] anchors, Factory, list-item and hoc-children roots, session-maybe remount per session; FactoryAncestryContext refuses a recursive render of the same factory, so the wait card is drawn by the shell outside conversation.content and portaled into the dock seat",
    reliedOnBy:
      "slot-registration.ts, styles-shell.ts, shell/BotSessionShell.tsx, managed-waits/portal.tsx, managed-waits/dock.tsx, managed-waits/card.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/index.ts",
    sha256: "8c725abe9eae50fb20f90152e74e02d58c67a8ed45c28c1237bfbb9b759bd2d9",
    reason:
      "rightbar.session registered with the sidebar store (its handle), children and inject; shortcut and seat wiring",
    reliedOnBy: "wiring/rightbar.ts, sidebar/store-handle.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/service.ts",
    sha256: "1eaff5425f42c42dde8257466b0dde7f8b998b9ca86422b357920ac5624a3a61",
    reason:
      "openResource/openTab require() an adopted store; commandTarget/toggleExpanded; closeIn; tabDomain",
    reliedOnBy: "sidebar/sweep-run.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/stores.ts",
    sha256: "43b8eafa2d43f6575864535920840fae393a58379d966c9517ec6703e3fb5542",
    reason:
      "SidebarRightState/SurfaceState shape, actions open and setExpanded, the sole-guide close rule",
    reliedOnBy: "sidebar/sweep-plan.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/tab-registry.ts",
    sha256: "62db3177692a101bcfc68227197d45e0ae0985f8d3e4c80b1fce9dfb3052c35d",
    reason: "tab type definition, bands, patterns and canOpen",
    reliedOnBy: "sidebar/file-tab.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/tab-domain.ts",
    sha256: "f39373f27d4ba88b3aff316020d92641e7c46cf6d45253c2d81d431ac3e07c40",
    reason: "occurrence(...).navigation: a tab's address and params",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/contract/slots.ts",
    sha256: "eb5870668f97cda98a6365f4b8ad982b7b232f19eb039c0283be5934937ec8fd",
    reason: "rightbar.session owner props; sidebar.right.pane.tab body hook (useTabInfo)",
    reliedOnBy: "sidebar/SessionRightbar.tsx, sidebar/RefusedFileTab.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/contract/seed.ts",
    sha256: "446f2fe013adc2f1d975d0058273cfb2ad04bb1ea3771e95961e5470202402f6",
    reason: "the guide kind and page addresses (the default page an expansion seeds)",
    reliedOnBy: "sidebar/sweep-plan.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/shell/RightbarRoot.tsx",
    sha256: "fe336b20fb4e9d6d70a2cc2f2d1108723443c5cec156e6f6203280a7860d2662",
    reason: "every Session view renders through the one rightbar.session slot",
    reliedOnBy: "wiring/rightbar.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/shell/SidebarRight.tsx",
    sha256: "ee9991f8c8f1e778a1b5a8b7089c311a50ee33c219bb76d48c57fdb1c8928b99",
    reason: "the stock seat closes the frame track when it stops being active",
    reliedOnBy: "wiring/rightbar.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/session-views.ts",
    sha256: "f59c4639d00002cfe38095784e15b94261cf5eeb39ab9e1f8690589df51c73da",
    reason: "which background Session views are retained (keepMounted tabs only)",
    reliedOnBy: "wiring/rightbar.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/shortcuts.ts",
    sha256: "169dd88f0cdcae1ac056d0ed7ea080a391b2c7bbad622c0ea87eb0ddaaf109f6",
    reason: "sidebar.right.toggle acts through the controller",
    reliedOnBy: "sidebar/sweep-plan.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-terminal",
    path: "src/client/index.ts",
    sha256: "f86572a468eb588e496227e9bf183a4a92b5a5938ffcd55d68e796aef468fab4",
    reason: "terminal.new opens a tab through the controller; the close handler",
    reliedOnBy: "sidebar/sweep-plan.ts",
  },
  {
    package: "@deepseek-ai/dsh-api-terminal-controller",
    path: "src/client/index.ts",
    sha256: "e5f361aed6809a0feedbc1e07375257e3976b7d520be6b41aab3264d5858505f",
    reason: "a PTY starts only when a terminal body mounts (view), not for a swept tab",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-files",
    path: "src/client/index.ts",
    sha256: "e8d94ebe1efd0eafc06675b696c8588df717793b923712dda8675e8dfcdd0b4c",
    reason:
      "workspace.files opens the files page through the controller; the tree Factory registration",
    reliedOnBy: "sidebar/sweep-plan.ts, files/FileTreeView.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-files",
    path: "src/client/FileTree.tsx",
    sha256: "7cd67b39f54da4170a3820fcd999a09bf22f1515f99e2069aac23102d3a243fb",
    reason:
      "sidebar.files.tree Factory input (FileTreeInput, current and currentRef; current also marks a revealed directory)",
    reliedOnBy: "dsh/sidebar-files.ts, files/FileTreeView.tsx, files/BrowseView.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-documentpreview",
    path: "src/client/TextPreview.module.css",
    sha256: "3c2b0a12888a0d877edc2e20d419f6992de6169f77a01f768ff060d30f3fa0f6",
    reason: "the navigated line's mark token (.lineMark)",
    reliedOnBy: "styles-files.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-browser",
    path: "src/client/index.ts",
    sha256: "ec48d63211ecdd0e386787402aee6c4e1f387c562e5c5b2f1da63672731824d4",
    reason: "the browser kind and its { url } params",
    reliedOnBy: "sidebar/navigation-params.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-plan",
    path: "src/client/index.ts",
    sha256: "a34acf71e72efe5a220daadf55872bad8ba152b58fc0b533e97f0d39bcff08ec",
    reason: "the plan kind and plan-review { planReview: { markdown, title } } params",
    reliedOnBy: "sidebar/navigation-params.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-reference",
    path: "src/client/index.ts",
    sha256: "bce65b95eb4e506cb2a6a93550f7e980a3a68f4b224c19ceb675031d86326e08",
    reason: "@-file chips open fileAddressFor(...) through openResource",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-util-workspace-path",
    path: "src/file-address.ts",
    sha256: "e54979d7970c09a777d9917a098ab0de8768c60dd198a97167480ffde9bc8f7c",
    reason: "parseFileAddress (copied)",
    reliedOnBy: "file-address.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-renderer",
    path: "src/client/registry.ts",
    sha256: "c66a5ca95339692de1afa3e3e8edd3e82025833f74db4b48567511ab89568392",
    reason:
      "entriesOfSlot returns entries with their store; store instances minted per scope on render; a registration's numeric priority, its chain ordering too",
    reliedOnBy: "sidebar/store-handle.ts, wiring/rightbar.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/focus.ts",
    sha256: "d91009907277ee9bad639b260527540bf8683e3d893ee7d92f82ca9fde98fb59",
    reason:
      "commandTarget/focusedTarget: shortcuts find a target only while the session has a surface",
    reliedOnBy: "sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/persistence.ts",
    sha256: "80076640f76a177382859a478112ac6675c655505960e583a3193556eba24811",
    reason: "the layout restored per session at store creation (closed unopened by the sweep)",
    reliedOnBy: "sidebar/sweep-plan.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-open-in-app",
    path: "src/client/context-menus.tsx",
    sha256: "e8eea518b7d16caaf1f9a15b7e338f63e7fcd0ed3a57cc9f356d2ba029bff439",
    reason:
      "the file context menu opens previews with openResourceIn (routed) and acts on Host paths (not routed; README known limits)",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-deliverables",
    path: "src/client/index.ts",
    sha256: "8cea7e2b8e2e46091ae0cc35f510bff89cce0d38b9ee9d9cf35c4b6c1374fc90",
    reason:
      "deliverable cards open files through the chat openFile (routed); changes review opens its own resource (refused)",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-deliverables",
    path: "src/client/Deliverables.tsx",
    sha256: "27073de8f939e35a072d525c1f50f05a51d4341ac97d5fd88f2e8fb0c07ef09e",
    reason: "a card body click previews through openFile; presented-file open/reveal does not",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-skill",
    path: "src/client/index.ts",
    sha256: "c99c6d28b23f6ab23a9434a4d096acf32381f37f9cae2869dde5a2605367bc84",
    reason: "skill file links open fileAddressFor(...) through openResource",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-resources",
    path: "src/client/resources.ts",
    sha256: "29af779c2234060d731dde6d78dde5d80897377fd6bfef8873e0a33f988ab46a",
    reason:
      "pin() opens the provider stream at once (a Host stat for a routed bot file address; README)",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/chat/message-chrome.ts",
    sha256: "5a6c83b48f4219b4c96d558f6177b4a3135a69c17b2ef714847ca2b7fd459271",
    reason:
      "formatRunDuration: minutes from 60 seconds and hours from 60 minutes, a whole-second clock",
    reliedOnBy: "main-view/run-duration.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/chat/RunningStatus.tsx",
    sha256: "9e3faed8b6244d33ae6d6b8076a11ca05689489dbaf5616acc7bd2aca3543a4f",
    reason:
      "the live run clock ticks every second and freezes while the Client cannot observe the Session",
    reliedOnBy: "main-view/ProgressRow.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/chat/ReasoningRow.tsx",
    sha256: "a70acff24c1ded8146c6a88bce9a3c59ffcc208dec789b94cafb7a3d8d215990",
    reason: "the reasoning disclosure: think icon and title, a one-line summary, the body under it",
    reliedOnBy: "main-view/ProcessView.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/chat/ReasoningRow.module.css",
    sha256: "5c28a61623c3bda67513c728422141921909d5227dbfb6c2e8a1a2e7e59079b1",
    reason:
      "the reasoning row: 24px row, 2px separator dot, secondary text tier, body indent of 22px",
    reliedOnBy: "styles-main-view.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/conversation-nodes/chat-snapshot-builder.ts",
    sha256: "a1dd1a9c276434039d866ee77766f1da89a945e5648a821e68a7f69e34fe37a9",
    reason:
      "nodes.turnDataSource(turn, kind): an identity-stable source of the data of one node kind in a turn, hidden nodes included",
    reliedOnBy: "main-view/use-turn-data.ts, dsh/chat.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/conversation-nodes/assistant.ts",
    sha256: "7dbf13220a118ccd74955b14e69460ce03972468c27fe4b15b5eef1b7f4c6929",
    reason: 'the "assistant-step" node: AssistantChatData { status, turn, step, blocks }',
    reliedOnBy: "dsh/chat.ts, main-view/process.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/conversation-nodes/tool.ts",
    sha256: "44f4dc9d4d65b829cb428161861d811909c10fbab2308ca46329150e10e2a402",
    reason: 'the "tool-call" node: ToolChatData { root } with recursively nested subCalls',
    reliedOnBy: "dsh/chat.ts, main-view/process.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-tool",
    path: "src/client/tool/models/tool-call-model.ts",
    sha256: "842bfe58676dc6175d3c7d833a6d4d183a47007fcbab778eb8caa82f8a2fe1bf",
    reason:
      "classifyTool (copied: TOOL_VARIANTS), the one-line summary keys, formatToolBody and the flattened result text (result images stay JSON in the bot row)",
    reliedOnBy: "main-view/tool-kind.ts, main-view/tool-row.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-tool",
    path: "src/client/tool/components/ToolRow.tsx",
    sha256: "7dc388f0c18663bd095231d747f59400d85e70655b91750842ab4a62be1ac321",
    reason:
      "the tool row: leading icon, title, 2px dot, summary, and the IN/OUT card of the expanded body",
    reliedOnBy: "main-view/ProcessView.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-tool",
    path: "src/client/tool/components/ToolRow.module.css",
    sha256: "668b84bd07e9f7ed7de2f40b1afc819bed65f8813f46b1ff84dcfa8c4efe43f1",
    reason:
      "the tool row and IN/OUT card measures and tokens (24px row, radius-lg card, 150px sections)",
    reliedOnBy: "styles-main-view.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-tool",
    path: "src/client/tool/ToolCallTree.module.css",
    sha256: "e01a95c5647e9bf92ab7ab6abfff3d31ec081f19c0d5e58522360cc590e4296c",
    reason: "the sub call tree: 22px indent, 8px padding, 0.5px l2 rule",
    reliedOnBy: "styles-main-view.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/queue/QueueDock.tsx",
    sha256: "49450c7d748c9807ecc72a2136e959a2e3739d11991729bb30fb58a263d5f4a6",
    reason:
      'QueueDock is registered in conversation.input.dock with id "queue" and order 20; bot-core registers the same id at BOT_SESSION_PRIORITY so the Main shows the pending messages itself',
    reliedOnBy: "wiring/queue-dock.ts",
  },
]
