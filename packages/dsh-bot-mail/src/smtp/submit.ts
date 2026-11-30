import SMTPConnection from "nodemailer/lib/smtp-connection"
import { type MailboxAccess, MailServerError } from "../access/mailbox"
import { connectionProblem, NO_STARTTLS, pinnedTls } from "../access/pin"

export interface Submission {
  readonly from: string
  readonly recipients: readonly string[]
  readonly raw: Uint8Array
}

export interface Submitted {
  readonly accepted: readonly string[]
  readonly rejected: readonly string[]
  readonly response: string
}

const TIMEOUT_MS = 60_000
const CLIENT_NAME = "dsh-bots"

type Step<T> = (run: (done: (error: Error | null, value?: T) => void) => void) => Promise<T>

function stepsOf(connection: SMTPConnection, signal: AbortSignal) {
  let fail: (error: unknown) => void = () => {}
  const broken = new Promise<never>((_resolve, reject) => {
    fail = reject
  })
  broken.catch(() => {})
  connection.on("error", (error: unknown) => fail(signal.aborted ? signal.reason : error))
  connection.on("end", () =>
    signal.aborted
      ? fail(signal.reason)
      : fail(new MailServerError("connection", "the mail server closed the connection")),
  )
  const step = <T>(run: (done: (error: Error | null, value?: T) => void) => void) =>
    Promise.race([
      broken,
      new Promise<T>((resolve, reject) => {
        run((error, value) => {
          if (error) reject(error)
          else resolve(value as T)
        })
      }),
    ])
  return step as <T>(...args: Parameters<Step<T>>) => Promise<T>
}

export async function submit(
  mailbox: MailboxAccess,
  submission: Submission,
  signal: AbortSignal,
): Promise<Submitted> {
  if (submission.recipients.length === 0) throw new Error("the message has no recipient")
  signal.throwIfAborted()
  const server = mailbox.smtp
  const connection = new SMTPConnection({
    host: server.host,
    port: server.port,
    secure: server.tls === "implicit",
    requireTLS: server.tls === "starttls",
    tls: pinnedTls(server.certificate),
    name: CLIENT_NAME,
    allowInternalNetworkInterfaces: true,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    logger: false,
  })
  const step = stepsOf(connection, signal)
  const abort = () => connection.close()
  signal.addEventListener("abort", abort, { once: true })
  try {
    try {
      await step<void>((done) => connection.connect((error) => done(error ?? null)))
    } catch (error) {
      throw connectionProblem(error)
    }
    if (!connection.secure) throw new MailServerError("tls", NO_STARTTLS)
    try {
      await step<boolean>((done) =>
        connection.login({ user: mailbox.username, pass: mailbox.password, method: "PLAIN" }, done),
      )
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === "EAUTH") {
        throw new MailServerError("login", "the mail server refused the login")
      }
      throw connectionProblem(error)
    }
    const info = await step<SMTPConnection.SentMessageInfo>((done) =>
      connection.send(
        { from: submission.from, to: [...submission.recipients] },
        Buffer.from(submission.raw),
        done,
      ),
    ).catch((error: unknown) => {
      throw new MailServerError(
        "server",
        `the mail server did not take the message: ${error instanceof Error ? error.message : String(error)}`,
      )
    })
    return {
      accepted: [...info.accepted],
      rejected: [...info.rejected],
      response: info.response,
    }
  } finally {
    signal.removeEventListener("abort", abort)
    connection.close()
  }
}
