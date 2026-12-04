import type { NoticeAgent, NoticeMessage } from "../../src/host/notices/delivery"

export function fakeNoticeAgent() {
  const state = {
    status: "idle" as "idle" | "running",
    inbox: [] as NoticeMessage[],
    history: [] as string[],
    handed: [] as string[],
  }
  const agent: NoticeAgent = {
    get status() {
      return state.status
    },
    queued: (id) => state.inbox.some((message) => message.id === id),
    unqueue(id) {
      state.inbox = state.inbox.filter((message) => message.id !== id)
    },
    recorded: (id) => state.history.includes(id),
    followup(message) {
      state.handed.push(`followup ${message.id}`)
      state.inbox.push(message)
      state.status = "running"
    },
    inject(message) {
      state.handed.push(`inject ${message.id}`)
      state.inbox.push(message)
    },
  }
  const record = () => {
    for (const message of state.inbox) state.history.push(message.id)
    const ids = state.inbox.map((message) => message.id)
    state.inbox = []
    return ids
  }
  return { state, agent, record }
}
