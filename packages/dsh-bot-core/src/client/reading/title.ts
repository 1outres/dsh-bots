export const TITLE_LIMIT = 99

export function titlePrefix(total: number): string {
  if (total <= 0) return ""
  return `(${total > TITLE_LIMIT ? `${TITLE_LIMIT}+` : total}) `
}

export interface TitleState {
  readonly base: string
  readonly written: string | undefined
  readonly prefix: string
}

export function createTitleState(title: string): TitleState {
  return { base: title, written: undefined, prefix: "" }
}

function reconcile(
  state: TitleState,
  current: string,
  prefix: string,
): { readonly state: TitleState; readonly write?: string } {
  const owns = state.written !== undefined && current === state.written
  const base = owns ? state.base : current
  const desired = prefix + base
  const written = desired === base ? undefined : desired
  if (desired === current) {
    return { state: { base, written: owns ? written : undefined, prefix } }
  }
  return { state: { base, written, prefix }, write: desired }
}

export function syncTitle(
  state: TitleState,
  current: string,
  prefix: string,
): { readonly state: TitleState; readonly write?: string } {
  return reconcile(state, current, prefix)
}

export function clearTitle(state: TitleState, current: string): string | undefined {
  if (state.written === undefined || current !== state.written) return undefined
  return state.base
}

export interface TitlePort {
  read(): string
  write(title: string): void
  observe(callback: () => void): () => void
}

export interface TitleKeeper {
  setTotal(total: number): void
  dispose(): void
}

export function createTitleKeeper(port: TitlePort): TitleKeeper {
  let state = createTitleState(port.read())
  let total = 0
  const sync = () => {
    const result = reconcile(state, port.read(), titlePrefix(total))
    state = result.state
    if (result.write !== undefined) port.write(result.write)
  }
  const stop = port.observe(sync)
  sync()
  return {
    setTotal(next) {
      total = next
      sync()
    },
    dispose() {
      stop()
      const base = clearTitle(state, port.read())
      if (base !== undefined) port.write(base)
    },
  }
}
