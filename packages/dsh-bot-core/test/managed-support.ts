import type {
  BotConnectionProvider,
  BotConnector,
  BotManagedConnectionProvider,
  ConnectionProviderReadiness,
  ConnectorJson,
  ManagedAccountState,
  ManagedOpening,
  ManagedRemoval,
  ManagedSignInSession,
  ManagedSignInStep,
  ManagedSignInTurn,
} from "../src/contract"
import { connectorTools } from "../src/contract"
import type { OAuthFetch } from "../src/host/connections/oauth"
import { botSubject } from "../src/shared/connectors"
import type { SecretBytes } from "../src/vault-contract"
import { connectionsSetup, OWNER } from "./connections-support"

export interface MailAccess {
  readonly mailbox: string
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

export const SIGN_IN: Extract<ManagedSignInStep, { kind: "form" }> = {
  kind: "form",
  id: "signin",
  fields: [
    { key: "username", kind: "email", required: true },
    { key: "password", kind: "secret", required: true },
  ],
}
export const VERIFY: ManagedSignInStep = {
  kind: "open-url",
  id: "verify",
  url: "https://verify.proton.test/?token=t1",
}
export const CODE: ManagedSignInStep = {
  kind: "form",
  id: "code",
  fields: [{ key: "code", kind: "code", required: true }],
}

export interface Gate {
  readonly reached: Promise<void>
  open(): void
}

function gate(): Gate & { wait(): Promise<void> } {
  let reach = () => {}
  let release = () => {}
  const reached = new Promise<void>((resolve) => {
    reach = resolve
  })
  const opened = new Promise<void>((resolve) => {
    release = resolve
  })
  return {
    reached,
    open: release,
    async wait() {
      reach()
      await opened
    },
  }
}

export interface FakeBridgeOptions {
  readonly parallel?: boolean
}

export function fakeBridge(options: FakeBridgeOptions = {}) {
  let readiness: ConnectionProviderReadiness = { state: "ready" }
  const accounts = new Map<string, ManagedAccountState>()
  const readinessListeners = new Set<() => void>()
  const accountListeners = new Set<(subject: string) => void>()
  const seen: SecretBytes[] = []
  const log: string[] = []
  let busy = 0
  let opening: ((subject: string) => ManagedOpening<MailAccess>) | undefined
  let removal: (() => Promise<ManagedRemoval>) | undefined
  let held: Map<string, ReturnType<typeof gate>> = new Map()
  let first: unknown
  let doneAs: string | undefined
  let reference: ConnectorJson | undefined
  let ending: ((outcome: string) => Promise<void>) | undefined
  let beginGate: ReturnType<typeof gate> | undefined
  const session = (again: boolean): ManagedSignInSession => {
    let user = ""
    let ended = false
    return {
      first:
        (first as ManagedSignInStep | undefined) ??
        (again
          ? {
              ...SIGN_IN,
              fields: [
                { key: "username", kind: "email", required: true, value: "ann@proton.test" },
                { key: "password", kind: "secret", required: true },
              ],
            }
          : SIGN_IN),
      async submit(stepId, answer): Promise<ManagedSignInTurn> {
        log.push(
          `submit ${stepId} ${Object.keys(answer.text).join(",")}|${Object.keys(answer.secrets).join(",")}`,
        )
        seen.push(...Object.values(answer.secrets))
        const hold = held.get(stepId)
        if (hold !== undefined) {
          held.delete(stepId)
          await hold.wait()
        }
        if (stepId === "signin") {
          user = answer.text.username ?? ""
          if (user === "boom@proton.test") throw new Error("Bridge stopped")
          const password = answer.secrets.password?.spent
            ? undefined
            : await answer.secrets.password?.use((bytes) => decode(bytes))
          if (user === "free@proton.test") {
            return { kind: "failed", reason: { en: "Bridge needs a paid plan" } }
          }
          if (password !== "hunter2") {
            return { kind: "step", step: SIGN_IN, problem: { en: "Wrong password" } }
          }
          return { kind: "step", step: VERIFY }
        }
        if (stepId === "verify") return { kind: "step", step: CODE }
        const code = await answer.secrets.code?.use((bytes) => decode(bytes))
        if (code !== "123456") {
          return { kind: "step", step: CODE, problem: { en: "Wrong code" } }
        }
        const subject = doneAs ?? `user-${user.split("@")[0]}`
        accounts.set(subject, { kind: "active" })
        return {
          kind: "done",
          account: { subject, email: user },
          reference: reference ?? { bridgeUserId: `b-${subject}` },
        }
      },
      async end(outcome) {
        log.push(`end ${outcome}`)
        if (ended) log.push("ended twice")
        ended = true
        busy -= 1
        if (ending !== undefined) await ending(outcome)
      },
    }
  }
  const provider: BotManagedConnectionProvider<MailAccess> = {
    kind: "managed",
    id: "proton",
    name: "Proton Mail",
    readiness: {
      read: () => readiness,
      subscribe(listener) {
        readinessListeners.add(listener)
        return () => readinessListeners.delete(listener)
      },
    },
    signIn: {
      async begin(request) {
        if (busy > 0 && options.parallel !== true) throw new Error("another account is signing in")
        busy += 1
        log.push(`begin${request.again === undefined ? "" : ` again ${request.again.subject}`}`)
        if (beginGate !== undefined) {
          const waiting = beginGate
          beginGate = undefined
          await waiting.wait()
        }
        return session(request.again !== undefined)
      },
    },
    accounts: {
      read: (subject) => accounts.get(subject) ?? { kind: "missing" },
      subscribe(listener) {
        accountListeners.add(listener)
        return () => accountListeners.delete(listener)
      },
    },
    async open(account) {
      log.push(`open ${account.subject} ${JSON.stringify(account.reference)}`)
      return (
        opening?.(account.subject) ?? {
          ok: true,
          access: { mailbox: `box-${account.subject}` },
          release: async () => {
            log.push(`release ${account.subject}`)
          },
        }
      )
    },
    async remove(account) {
      log.push(`remove ${account.subject}`)
      if (removal !== undefined) return removal()
      accounts.delete(account.subject)
      return { removed: true }
    },
  }
  return {
    provider: provider as BotConnectionProvider,
    log,
    seen,
    accounts,
    ends: () => log.filter((line) => line.startsWith("end ")),
    setReadiness(next: ConnectionProviderReadiness) {
      readiness = next
      for (const listener of [...readinessListeners]) listener()
    },
    setAccount(subject: string, state: ManagedAccountState) {
      accounts.set(subject, state)
      for (const listener of [...accountListeners]) listener(subject)
    },
    answerOpen(next: ((subject: string) => ManagedOpening<MailAccess>) | undefined) {
      opening = next
    },
    answerRemove(next: (() => Promise<ManagedRemoval>) | undefined) {
      removal = next
    },
    hold(stepId: string): Gate {
      const created = gate()
      held = new Map([...held, [stepId, created]])
      return created
    },
    holdBegin(): Gate {
      beginGate = gate()
      return beginGate
    },
    firstStep(step: unknown) {
      first = step
    },
    finishAs(subject: string | undefined) {
      doneAs = subject
    },
    referenceOf(value: ConnectorJson | undefined) {
      reference = value
    },
    onEnd(work: ((outcome: string) => Promise<void>) | undefined) {
      ending = work
    },
  }
}

const tools = connectorTools<MailAccess>()

export function protonMail(log: string[]): BotConnector<undefined, MailAccess> {
  return {
    id: "pmail",
    name: "Proton Mail",
    subjects: ["bot"],
    sessions: "main",
    connections: { kind: "managed", provider: "proton" },
    tools: [
      tools.tool({
        name: "read",
        description: "Read a message.",
        parameters: { id: { type: "string", required: true } },
        permission: "allow",
        preview: (args) => ({ title: `Read ${args.id}?`, fields: [] }),
        async execute(args, run) {
          log.push(`read ${args.id} in ${run.connection?.access.mailbox}`)
          return { data: { id: args.id } }
        },
      }),
    ],
  }
}

const noFetch: OAuthFetch = async () => {
  throw new Error("no OAuth here")
}

export function managedSetup(options: FakeBridgeOptions = {}) {
  const bridge = fakeBridge(options)
  const reads: string[] = []
  const connector = protonMail(reads)
  const setup = connectionsSetup({
    providers: [],
    connectors: [connector as BotConnector<unknown, unknown>],
    fetch: noFetch,
  })
  let unregister = setup.providers.register(bridge.provider)
  const provider = {
    unregister: () => unregister(),
    register: () => {
      unregister = setup.providers.register(bridge.provider)
    },
  }
  const attemptOf = (id: string) => setup.panel.attempt(OWNER, id)
  const signInAnn = async (attemptId: string) => {
    await setup.panel.submit(OWNER, attemptId, "signin", {
      values: { username: "ann@proton.test", password: "hunter2" },
    })
    await setup.panel.submit(OWNER, attemptId, "verify", { values: {} })
    return setup.panel.submit(OWNER, attemptId, "code", { values: { code: "123456" } })
  }
  const connect = async (request: Record<string, unknown> = {}) => {
    const begun = await setup.panel.begin(OWNER, {
      provider: "proton",
      services: ["pmail"],
      subject: botSubject("b1"),
      ...request,
    })
    return signInAnn(begun.id)
  }
  return { ...setup, bridge, reads, connector, attemptOf, connect, signInAnn, provider }
}

export const call = (args: Record<string, string>) => ({
  botId: "b1",
  sessionId: "main-1",
  caller: "main" as const,
  connectorId: "pmail",
  tool: "read",
  args,
})
