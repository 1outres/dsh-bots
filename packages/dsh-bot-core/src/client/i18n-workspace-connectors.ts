export const WORKSPACE_CONNECTORS_EN = {
  "global.workspaces": "Workspaces",
  "workspaceConnectors.loading": "Loading Workspaces…",
  "workspaceConnectors.none": "No Workspace yet",
  "workspaceConnectors.gone": "This Workspace is no longer in DSH",
  "workspaceConnectors.unavailable": "The connectors of this Workspace are unavailable: {message}",
  "workspaceConnectors.noConnectors": "No installed connector can be used in Workspaces",
  "workspaceConnectors.connectAccount": "Connect an account",
  "workspaceConnectors.assigned": "Use {account} in this Workspace",
  "workspaceConnectors.confirm.allow.ask":
    "It acts outside DSH and may not be undone; sessions in this Workspace will run it without asking you.",
  "workspaceConnectors.confirm.allow.disallow":
    "It is hidden from sessions by default; sessions in this Workspace will see it and run it without asking you.",
} as const

export const WORKSPACE_CONNECTORS_JA: {
  readonly [Key in keyof typeof WORKSPACE_CONNECTORS_EN]: string
} = {
  "global.workspaces": "ワークスペース",
  "workspaceConnectors.loading": "ワークスペースを読み込んでいます…",
  "workspaceConnectors.none": "ワークスペースはまだありません",
  "workspaceConnectors.gone": "このワークスペースは DSH にもうありません",
  "workspaceConnectors.unavailable":
    "このワークスペースのコネクターの設定を利用できません: {message}",
  "workspaceConnectors.noConnectors": "ワークスペースで使えるコネクターは入っていません",
  "workspaceConnectors.connectAccount": "アカウントをつないでください",
  "workspaceConnectors.assigned": "{account} をこのワークスペースで使う",
  "workspaceConnectors.confirm.allow.ask":
    "DSH の外で動作し、取り消せないことがあります。このワークスペースのセッションは確認なしで実行します。",
  "workspaceConnectors.confirm.allow.disallow":
    "既定ではセッションに見せないツールです。このワークスペースのセッションはこれを使えるようになり、確認なしで実行します。",
}
