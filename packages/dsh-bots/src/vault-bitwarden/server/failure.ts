export type RequestFailureReason = "unreachable" | "timeout" | "aborted" | "too-large"

const REQUEST_MESSAGES: Readonly<Record<RequestFailureReason, string>> = {
  unreachable: "the server could not be reached",
  timeout: "the server took too long to answer",
  aborted: "the request was cancelled",
  "too-large": "the server sent an answer that is too large",
}

export class RequestFailure extends Error {
  constructor(readonly reason: RequestFailureReason) {
    super(REQUEST_MESSAGES[reason])
  }
}

export type ServerFailureReason =
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "rate-limited"
  | "redirect"
  | "refused"
  | "server"
  | "invalid-response"

const SERVER_MESSAGES: Readonly<Record<ServerFailureReason, string>> = {
  unauthorized: "the server did not accept the login",
  forbidden: "the account may not read this",
  "not-found": "the item was not found",
  "rate-limited": "the server is limiting how often it is asked",
  redirect: "the server answered with a redirect",
  refused: "the server did not accept the request",
  server: "the server failed",
  "invalid-response": "the server sent an answer this provider cannot read",
}

export class ServerFailure extends Error {
  constructor(
    readonly reason: ServerFailureReason,
    message: string = SERVER_MESSAGES[reason],
  ) {
    super(message)
  }
}
