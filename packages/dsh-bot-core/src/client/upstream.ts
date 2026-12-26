export const UPSTREAM_DSH_VERSION = "0.4.0-rc.1"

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
    sha256: "f7bfce31ea012748547811e7b7ea308a4436d10be0112c4b23efd4994e9d7af6",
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
    sha256: "3c90b1d9653d63548375cc400c36adc9819927992985e1a39e9cfb3edbe3b91e",
    reason: ".root and width-handle rules",
    reliedOnBy: "styles-shell.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/ConversationContent.tsx",
    sha256: "88374fe8625b61f34dbc344553037ccbdf2b9d644bb7f581c1141f01279f0e05",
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
    sha256: "97d62178a645b874cb5b4bc5732abc1bd99aacebbf6cf2a3f9800705edffebfe",
    reason:
      "ConversationRoot registered in main.conversation at the default priority, declaring conversation.header and injecting openWorkspace into the shell; the conversation.content Factory; InputBar registered in the single session-maybe conversation.composer.bar at the default priority",
    reliedOnBy:
      "wiring/shell.ts, shell/BotSessionShell.tsx, dsh/conversation.ts, slot-priority.ts, wiring/main-composer.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/contract/slots.ts",
    sha256: "e91020cd04a57fed0532f854eb8857aa25371b641c0058a5eb40767ecb8d32dc",
    reason:
      "main.conversation and conversation.content props (the views position gets the session kit, so useChat; the content input takes onWorkspaceSelected and variant main | embedded); conversation.input.model and conversation.input.permission, the composer's single session-scoped model and permission seats; ComposerBarOwnerProps",
    reliedOnBy:
      "dsh/conversation.ts, main-view/MainConversationView.tsx, shell/BotSessionShell.tsx, wiring/composer-seats.ts, main-input/MainComposer.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/InputBar.tsx",
    sha256: "0637b9d74ec249e0a23950d4f92ef04eece3ea4c8e0e8a2719d238511680c685",
    reason:
      "the composer tool row renders the conversation.input.model and conversation.input.permission seats (and nothing in their place when they are empty); the stats dock, ContextMeter and conversation.input.overlay (/ and @ menus) live inside this bar, so replacing the bar removes them; its card markup is what main-input/MainComposer.tsx draws again",
    reliedOnBy: "wiring/composer-seats.ts, main-input/MainComposer.tsx, styles-main-composer.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/skeleton/InputBar.module.css",
    sha256: "4d0d47fee40e371a2e4f1966d17e1702ada7b62c565fb3f93bb9c071d6900de9",
    reason: "the composer card's measures and tokens (card, input, row, add and primary buttons)",
    reliedOnBy: "styles-main-composer.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-model-selection",
    path: "src/client/index.ts",
    sha256: "813df330a3f54ba54147ee3234758a115ac72010845f34c8bc5d6fb8ea52669a",
    reason:
      "the model picker's two entries: the conversation.input.model seat (registered without a priority, so at 0, where a plugin replacing the picker shadows it from below and BOT_SESSION_PRIORITY shadows both) and the /model command contribution",
    reliedOnBy: "wiring/composer-seats.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-permission-presets",
    path: "src/client/index.ts",
    sha256: "34aacaab94d1f117e95d6343cc36dd4d26d8d77324d7a3ac78044593d20e5655",
    reason:
      "the permission selector's two entries: the conversation.input.permission seat (registered without a priority, so at 0, where BOT_SESSION_PRIORITY shadows it) and the /permission command decoration",
    reliedOnBy: "wiring/composer-seats.ts, slot-priority.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/apply.ts",
    sha256: "3a5ebfc74b74ff38680e2168f5f904673de564830438ac0c6c876ac2a0caafe3",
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
    sha256: "68630fe822e7943658c739478848d72ac803ca511776d6f3cce5cb02c61cf8aa",
    reason: "the tool-call node's data { root: ToolCallBlock }",
    reliedOnBy: "dsh/approval.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/contract/snapshot.ts",
    sha256: "5a37ce86259539230e1769a014937334d53089e5143ebe459dcd8eab3da98bc0",
    reason:
      "the useChat snapshot: nodes.values() lists the loaded Chat nodes; nodes.turnDataSource (the Main view's progress row, streaming reply and process)",
    reliedOnBy: "dsh/approval.ts, dsh/chat.ts, main-view/use-turn-data.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-conversation",
    path: "src/client/contract/records.ts",
    sha256: "2a5b5c1d07effed42052e07a6931a69df5996ad411919814ce254932c9026e9b",
    reason:
      "ToolCallBlock: a preparing call, a started call with argsRaw, or a tool-result (isError, error, call, content, meta), each with callId, name and subCalls (the calls made from run_code); PartialAssistant and AssistantBlock",
    reliedOnBy: "dsh/approval.ts, dsh/chat.ts, workspace-connectors/approval-call.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-approval",
    path: "src/client/contract/slots.ts",
    sha256: "b48194f0287d935b1f174ca0092d28a519cc91bda80bcae713cf8339cc2bbb5a",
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
    sha256: "bff7644aa4a64bfef3087d196ded9a0bf2e51cd7dd3a89ca32fc096d57524b93",
    reason:
      "a user row renders the conversation.chat.user.before chain with { source, kind } above its bubble (not for pending or echo rows)",
    reliedOnBy: "message-origin.tsx, wiring/message-origin.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/contract/slots.ts",
    sha256: "db52e1bbaf9946150ee0122b65a8e8fb4bcd39f989558c212d60b0643cd553aa",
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
    sha256: "51c7aef6aca17b62bb88b59657c21372608c4c9827a4d47d27fcce92f0ea2e3c",
    reason:
      "uiSession.adapter.current, the main binding; pendingInteractions, the highest-precedence wait of every session, and registerPendingInteraction",
    reliedOnBy:
      "main-session.ts, dsh/session.ts, wiring/managed-waits.ts, managed-waits/waits.ts, managed-waits/portal.tsx",
  },
  {
    package: "@deepseek-ai/dsh-api-session-controller",
    path: "src/client/contract/sessions.ts",
    sha256: "7f6d464611a93668a04c41ab6ec8f8c8491fd607c1c7fbdec68dfddba4961069",
    reason:
      "ctx.sessions.retain / subagentAddress and SessionTarget, SessionReference and SessionRetainOptions",
    reliedOnBy: "dsh/session.ts, dsh/context.ts, managed-waits/session.ts",
  },
  {
    package: "@deepseek-ai/dsh-api-session-controller",
    path: "src/client/sessions/service.ts",
    sha256: "4c689cafa514ff6b07ef8b1a54688a14ad2f5d4df995be137870d20ed8463c17",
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
    sha256: "98a7f9858b75486e22beb0a275e788fdf2ce4c4062e4d7525cf16ce2a5222957",
    reason:
      "the saved selection is restored only once the session and Workspace lists are ready (watchNavigation), synchronously for a non-blank or Workspace-less session",
    reliedOnBy: "main-session.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-connection",
    path: "src/client/index.ts",
    sha256: "98ca21fd9ed4efa9646b42b1deda15e673df852744ca0c8b66034f10c164851a",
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
    sha256: "c74079c5f73c058426079f8cfbc9ee7b35639658fd456d8f94b8507e128bc65f",
    reason:
      "renderSlot child authorization, [data-slot] anchors, Factory, list-item and hoc-children roots, session-maybe remount per session; FactoryAncestryContext refuses a recursive render of the same factory, so the wait card is drawn by the shell outside conversation.content and portaled into the dock seat",
    reliedOnBy:
      "slot-registration.ts, styles-shell.ts, shell/BotSessionShell.tsx, managed-waits/portal.tsx, managed-waits/dock.tsx, managed-waits/card.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/index.ts",
    sha256: "413e673c1e9df3fd27d60fc57a69a6582c864673bbf790257d8db1e877df0f4a",
    reason:
      "rightbar.session registered with the sidebar store (its handle), children and inject; shortcut and seat wiring; the registration opens the frame's column for an arriving session whose layout is expanded, before its seat renders, and only the stock seat closes it",
    reliedOnBy:
      "wiring/rightbar.ts, sidebar/store-handle.ts, sidebar/SessionRightbar.tsx, sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/service.ts",
    sha256: "032442c61e6ddefabcfad60bbe7bf2079635084d8fc3769ecd691cfbe4f0e1e8",
    reason:
      "openResource/openTab require() an adopted store; commandTarget/toggleExpanded; closeIn; tabDomain",
    reliedOnBy: "sidebar/sweep-run.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/stores.ts",
    sha256: "9f81e37d9985d78ee3f37243f549ff4b817ea09e8e5835babf21f76a027dad74",
    reason:
      "SidebarRightState/SurfaceState shape, actions open and setExpanded, the sole-guide close rule",
    reliedOnBy: "sidebar/sweep-plan.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/tab-registry.ts",
    sha256: "eb981e88f4faf2aff857fe80b625a5f9fcabf08e15cbd5667ab9fcb3a4a60e97",
    reason: "tab type definition, bands, patterns and canOpen",
    reliedOnBy: "sidebar/file-tab.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/tab-domain.ts",
    sha256: "6dc14dd5f0bd5c22f7b40339434ed998a7fabbfda45b2467da1f251f4061d9ca",
    reason: "occurrence(...).navigation: a tab's address and params",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/contract/slots.ts",
    sha256: "fd0e0a86d9fbc14df8f1200b0e60679202ecbcbedc6e202f74d3e15d71917ceb",
    reason: "rightbar.session owner props; sidebar.right.pane.tab body hook (useTabInfo)",
    reliedOnBy: "sidebar/SessionRightbar.tsx, sidebar/RefusedFileTab.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/contract/seed.ts",
    sha256: "642121404b647befdf51e3f9fb1e30e88ffb32317ff46a5c1de9c9429124586e",
    reason: "the guide kind and page addresses (the default page an expansion seeds)",
    reliedOnBy: "sidebar/sweep-plan.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/shell/RightbarRoot.tsx",
    sha256: "04b39766c564016ee02816efc78cc66269250a9bb2e4a7535c13536f63a187ec",
    reason: "every Session view renders through the one rightbar.session slot",
    reliedOnBy: "wiring/rightbar.ts, sidebar/SessionRightbar.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/shell/SidebarRight.tsx",
    sha256: "fca40a3c18dc834f0e32a22cd9e86b6c601c7a16b83a2b5da5b3a1727e87b562",
    reason: "the stock seat closes the frame track when it stops being active",
    reliedOnBy: "wiring/rightbar.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-right",
    path: "src/client/session-views.ts",
    sha256: "e0cf6198118cea72875a74b6aead7b7e75f0445179d68371fc469570a9427a10",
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
    sha256: "8eaa2ad16faf97751a2ca99bc4dc1b9007a1366489e7b1a5c6e4f403b0df6642",
    reason: "a PTY starts only when a terminal body mounts (view), not for a swept tab",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-files",
    path: "src/client/index.ts",
    sha256: "88233dd277f82c1a2609685264473c034dc216d8604ae0c8b34c46dcd0869c5c",
    reason:
      "workspace.files opens the files page through the controller; the tree Factory registration",
    reliedOnBy: "sidebar/sweep-plan.ts, files/FileTreeView.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-files",
    path: "src/client/FileTree.tsx",
    sha256: "12f644f12c3b53469255a7006d8eb5504ccf01b4d8b49d38ac86e23ae658744c",
    reason:
      "sidebar.files.tree Factory input (FileTreeInput, current and currentRef; current also marks a revealed directory)",
    reliedOnBy: "dsh/sidebar-files.ts, files/FileTreeView.tsx, files/BrowseView.tsx",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-sidebar-documentpreview",
    path: "src/client/TextPreview.module.css",
    sha256: "f73c3a16bb2737d26fc85387c02e85028f65fb23f6f433d38f3db44ba8bc4f45",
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
    sha256: "1beefbef036bf864b92fdb0883fc7f01d5d42a910b743e6706a3423aeae87690",
    reason: "the plan kind and plan-review { planReview: { markdown, title } } params",
    reliedOnBy: "sidebar/navigation-params.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-reference",
    path: "src/client/index.ts",
    sha256: "248b4fa58bdb9ec257e0acc560fc4dce8015c7c4fea66da50ad9e213ca8ac221",
    reason: "@-file chips open fileAddressFor(...) through openResource",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-util-workspace-path",
    path: "src/file-address.ts",
    sha256: "9d4d1b5781075a9f6bc1d511116d26f1b31b00c24d961debe293b35f7db0a0ac",
    reason: "parseFileAddress (copied), with the ?host= of a file on an execution host",
    reliedOnBy: "file-address.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-renderer",
    path: "src/client/registry.ts",
    sha256: "f3c378f282a036a481be5f9d9947bed56ac32f985c9d051615a234324354bc07",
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
    sha256: "660b22bc7133b9c441f50bdb65af443a85bb393f31daf5a4434143517e83a141",
    reason:
      "the file context menu opens previews with openResourceIn (routed) and acts on Host paths (not routed; README known limits)",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-deliverables",
    path: "src/client/index.ts",
    sha256: "d6ac8afd235f04e7c12588397f4be04e3c998fc87367c26e676be9b9053cf1c2",
    reason:
      "deliverable cards open files through the chat openFile (routed); changes review opens its own resource (refused)",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-deliverables",
    path: "src/client/Deliverables.tsx",
    sha256: "137b741d8a63c30bc75397f04e1fd17caeb8732e919d7fede99bfaa3c899beef",
    reason: "a card body click previews through openFile; presented-file open/reveal does not",
    reliedOnBy: "sidebar/sweep-run.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-skill",
    path: "src/client/index.ts",
    sha256: "cc7a31116deb6c63cfa67c67df7116e14762e63d05e36b23d98551168f8c8983",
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
    sha256: "69e9d3a9651b5aa609e56f68bab6efe202ba73940ae2f033676608bbff714552",
    reason:
      "nodes.turnDataSource(turn, kind): an identity-stable source of the data of one node kind in a turn, hidden nodes included",
    reliedOnBy: "main-view/use-turn-data.ts, dsh/chat.ts",
  },
  {
    package: "@deepseek-ai/dsh-client-ui-chat",
    path: "src/client/conversation-nodes/assistant.ts",
    sha256: "c4630f9bec2ffe4a5c669e67f571cf2099b67f311c794731748510b8e37de112",
    reason:
      'the "assistant-step" node: AssistantChatData { status, turn, step, blocks }, where the streaming reply has the status "running"',
    reliedOnBy: "dsh/chat.ts, main-view/process.ts, main-view/live-turn.ts",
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
    sha256: "1d9263bde43d9e42be82b8392a47c678695e7275db4fe513ea8f7536bf02be71",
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
    sha256: "b79728fcbf7f35c102d092f5b289130788765f4f1eb709a4e3a2e49887952367",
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
    sha256: "7abeff745ab1511e9f9b6977e185882a67fa0344589578fcb4c6329cc791bf1e",
    reason:
      'QueueDock is registered in conversation.input.dock with id "queue" and order 20; bot-core registers the same id at BOT_SESSION_PRIORITY so the Main shows the pending messages itself',
    reliedOnBy: "wiring/queue-dock.ts",
  },
]
