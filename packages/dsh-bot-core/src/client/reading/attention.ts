import { createStore, type Observable } from "../observable"

export interface Attention {
  readonly visible: boolean
  readonly focused: boolean
}

export function attended(attention: Attention): boolean {
  return attention.visible && attention.focused
}

export interface AttentionDocument {
  readonly hidden: boolean
  hasFocus(): boolean
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface AttentionWindow {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}

export interface AttentionStore extends Observable<Attention> {
  dispose(): void
}

export function readAttention(doc: Pick<AttentionDocument, "hidden" | "hasFocus">): Attention {
  return { visible: !doc.hidden, focused: doc.hasFocus() }
}

export function createAttentionStore(doc: AttentionDocument, win: AttentionWindow): AttentionStore {
  const state = createStore<Attention>(
    readAttention(doc),
    (left, right) => left.visible === right.visible && left.focused === right.focused,
  )
  const refresh = () => state.set(readAttention(doc))
  doc.addEventListener("visibilitychange", refresh)
  win.addEventListener("focus", refresh)
  win.addEventListener("blur", refresh)
  return {
    getSnapshot: state.getSnapshot,
    subscribe: state.subscribe,
    dispose() {
      doc.removeEventListener("visibilitychange", refresh)
      win.removeEventListener("focus", refresh)
      win.removeEventListener("blur", refresh)
    },
  }
}
