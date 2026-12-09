import type { McpInputIssue, McpProblemText } from "@1outres/dsh-bot-core"
import {
  MCP_OAUTH_SCOPE_MAX,
  MCP_OAUTH_SCOPES_MAX,
  MCP_SERVER_NAME_MAX,
  MCP_SERVER_URL_MAX,
  MCP_STDIO_ACCOUNT_ENV_MAX,
  MCP_STDIO_ARG_MAX,
  MCP_STDIO_ARGS_LENGTH_MAX,
  MCP_STDIO_ARGS_MAX,
  MCP_STDIO_COMMAND_MAX,
  MCP_STDIO_CWD_MAX,
  MCP_STDIO_ENV_MAX,
  MCP_STDIO_ENV_VALUE_MAX,
  MCP_STDIO_SETUP_MAX,
} from "@1outres/dsh-bot-core"
import type { McpFailure } from "./failures"

export const CHANGED_TOOLS_TEXT =
  "The tools of this MCP server changed. Check them in the dsh-bots settings."

export const RESTARTED_TEXT =
  "The server was started again after it ended. The earlier call was not repeated."

export const STDIO_AUTH_TEXT =
  "a stdio MCP server has no auth; put its secrets in the account environment variables"

export const STDIO_ENV_TEXT =
  "the environment variable names are letters, digits and _, starting with a letter or _"

export const NEEDS_SIGN_IN_TEXT = {
  en: "The MCP server did not accept the access of this account. Sign in to it again in the dsh-bots settings.",
  ja: "MCP サーバがこのアカウントのアクセスを受け付けませんでした。dsh-bots の設定でもう一度サインインしてください。",
}

export function insufficientScopeText(scope: string | undefined): string {
  return scope === undefined || scope === ""
    ? "The MCP server needs a permission this account does not have."
    : `The MCP server needs the scope "${scope}", which this account does not have.`
}

export function unauthorizedText(): McpProblemText {
  return {
    en: "The MCP server did not accept the token. Check it with the owner of the server.",
    ja: "MCP サーバがトークンを受け付けませんでした。サーバの管理者に確かめてください。",
  }
}

export function forbiddenText(): McpProblemText {
  return {
    en: "The MCP server refused this token. It may lack a permission the tools need.",
    ja: "MCP サーバがこのトークンを断りました。ツールに要る権限が足りないかもしれません。",
  }
}

export function accountText(detail: string): McpProblemText {
  return {
    en: `This account cannot be used now: ${detail}`,
    ja: `このアカウントは今は使えません: ${detail}`,
  }
}

export function unreachableText(detail: string): McpProblemText {
  return {
    en: `This URL did not answer: ${detail}`,
    ja: `この URL から応答がありませんでした: ${detail}`,
  }
}

export function notMcpText(): McpProblemText {
  return {
    en: "This URL did not answer like an MCP server. Check the URL and that the server speaks Streamable HTTP.",
    ja: "この URL は MCP サーバの応答を返しませんでした。URL と、サーバが Streamable HTTP で応答することを確かめてください。",
  }
}

export function statusText(status: number): McpProblemText {
  return {
    en: `The MCP server answered with the status ${status}. Check the server.`,
    ja: `MCP サーバが状態 ${status} を返しました。サーバを確かめてください。`,
  }
}

export function protocolVersionText(version: string): McpProblemText {
  return {
    en: `The MCP server uses the protocol version "${version}", which dsh-bots does not know.`,
    ja: `MCP サーバがプロトコルの版「${version}」を使っています。dsh-bots はこの版を知りません。`,
  }
}

export function failedText(detail: string): McpProblemText {
  return {
    en: `The MCP server could not check this token: ${detail}`,
    ja: `MCP サーバがトークンを確かめられませんでした: ${detail}`,
  }
}

export function toolListRefusedText(detail: string): McpProblemText {
  return {
    en: `The MCP server did not give its tool list: ${detail}`,
    ja: `MCP サーバがツールの一覧を返しませんでした: ${detail}`,
  }
}

export function registrationText(detail: string): McpProblemText {
  return {
    en: `This server is saved, but its connector could not be registered: ${detail}`,
    ja: `このサーバは保存されていますが、コネクターを登録できませんでした: ${detail}`,
  }
}

export function loadFailedText(detail: string): McpProblemText {
  return {
    en: `The tools could not be loaded: ${detail}`,
    ja: `ツールを読み込めませんでした: ${detail}`,
  }
}

type ServerFailure = Exclude<McpFailure, { readonly kind: "refused" | "failed" }>

function serverText(failure: ServerFailure): McpProblemText {
  switch (failure.kind) {
    case "unauthorized":
      return unauthorizedText()
    case "forbidden":
      return forbiddenText()
    case "account":
      return accountText(failure.detail)
    case "unreachable":
      return unreachableText(failure.detail)
    case "not-mcp":
      return notMcpText()
    case "status":
      return statusText(failure.status)
    case "protocol-version":
      return protocolVersionText(failure.version)
  }
}

export function verifyText(failure: McpFailure): McpProblemText {
  switch (failure.kind) {
    case "refused":
    case "failed":
      return failedText(failure.detail)
    default:
      return serverText(failure)
  }
}

export function loadProblemText(failure: McpFailure): McpProblemText {
  switch (failure.kind) {
    case "refused":
      return toolListRefusedText(failure.detail)
    case "failed":
      return loadFailedText(failure.detail)
    default:
      return serverText(failure)
  }
}

export function discoveryText(detail: string): McpProblemText {
  return {
    en: `The authorization server could not be read: ${detail}`,
    ja: `認可サーバを読み取れませんでした: ${detail}`,
  }
}

export function clientRegistrationText(detail: string): McpProblemText {
  return {
    en: `The OAuth client could not be registered: ${detail}`,
    ja: `OAuth クライアントを登録できませんでした: ${detail}`,
  }
}

const SERVER_ID_TEXT =
  "the server id must be lower-case letters, digits and _, start with a letter and be at most 24 characters"

export function inputIssueText(issue: McpInputIssue): string {
  switch (issue.kind) {
    case "id-empty":
    case "id-format":
      return SERVER_ID_TEXT
    case "id-reserved":
      return "this id belongs to another connector"
    case "name-empty":
      return "the server name is empty"
    case "name-long":
      return `the server name is longer than ${MCP_SERVER_NAME_MAX} characters`
    case "name-line":
      return "the server name must be one line"
    case "url-empty":
    case "url-long":
      return `the server URL must be 1 to ${MCP_SERVER_URL_MAX} characters`
    case "url-invalid":
      return "the server URL is not a URL that starts with https:// or http://"
    case "url-credentials":
      return "the server URL must not hold a name or a password"
    case "url-fragment":
      return "the server URL must not have a # part"
    case "header-name-empty":
      return "the header name is empty"
    case "header-name-invalid":
      return "the header name is not a header name"
    case "header-name-reserved":
      return "the header is set by bot-core or by the MCP client"
    case "command-empty":
    case "command-long":
      return `the command must be 1 to ${MCP_STDIO_COMMAND_MAX} characters`
    case "command-line":
      return "the command must be one line"
    case "args-many":
      return `the arguments are more than ${MCP_STDIO_ARGS_MAX}`
    case "arg-long":
      return `an argument is longer than ${MCP_STDIO_ARG_MAX} characters`
    case "args-long":
      return `the arguments are longer than ${MCP_STDIO_ARGS_LENGTH_MAX} characters`
    case "args-nul":
      return "an argument has a NUL"
    case "cwd-empty":
    case "cwd-long":
      return `the working directory must be 1 to ${MCP_STDIO_CWD_MAX} characters`
    case "cwd-line":
      return "the working directory must be one line"
    case "env-name":
      return `the environment name "${issue.name}" is not valid: ${STDIO_ENV_TEXT}`
    case "env-many":
      return `the environment has more than ${MCP_STDIO_ENV_MAX} values`
    case "env-value-long":
      return `the environment value "${issue.name}" is longer than ${MCP_STDIO_ENV_VALUE_MAX} characters`
    case "env-nul":
      return `the environment value "${issue.name}" has a NUL`
    case "account-env-name":
      return `the account environment name "${issue.name}" is not valid: ${STDIO_ENV_TEXT}`
    case "account-env-duplicate":
      return `the account environment names have "${issue.name}" twice`
    case "account-env-many":
      return `there are more than ${MCP_STDIO_ACCOUNT_ENV_MAX} account environment names`
    case "account-env-in-env":
      return `"${issue.name}" is in both env and accountEnv`
    case "setup-long":
      return `the setup is longer than ${MCP_STDIO_SETUP_MAX} characters`
    case "setup-nul":
      return "the setup has a NUL"
    case "scopes-many":
      return `there are more than ${MCP_OAUTH_SCOPES_MAX} scopes`
    case "scope-format":
      return `the scope "${issue.name}" must be one word`
    case "scope-long":
      return `a scope is longer than ${MCP_OAUTH_SCOPE_MAX} characters`
    case "scope-duplicate":
      return `the scope "${issue.name}" is listed twice`
  }
}
