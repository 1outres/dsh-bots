import type { NoticeStore } from "../notices"
import type { Observable } from "../observable"
import type { MigrationState } from "./client"
import { migrationNoticeOf } from "./report"

export function wireMigrationNotice(
  client: Observable<MigrationState>,
  notices: Pick<NoticeStore, "show">,
): () => void {
  let shown = false
  const check = () => {
    if (shown) return
    const state = client.getSnapshot()
    if (state.status !== "ready") return
    const notice = migrationNoticeOf(state.view)
    if (notice === undefined) return
    shown = true
    notices.show({ kind: "migration", ...notice })
  }
  const off = client.subscribe(check)
  check()
  return off
}
