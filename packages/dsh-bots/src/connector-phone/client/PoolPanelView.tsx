import type { PoolCommand } from "../shared/pool"
import type { Translate } from "./dsh"
import { PhoneCard } from "./PhoneCard"
import type { PoolState } from "./pool-session"

export interface PoolPanelViewProps {
  readonly t: Translate
  readonly state: PoolState
  onAct(command: PoolCommand): void
  onReconnect(): void
}

export function PoolPanelView({ t, state, onAct, onReconnect }: PoolPanelViewProps) {
  const { status, pool, botId, exit, failure } = state
  const busy = state.busy || status !== "connected"
  return (
    <>
      <div className="dsph-line">
        <h2 className="dsph-heading">{t("title")}</h2>
        <span className="dsph-spacer" />
        {status !== "connected" && (
          <span className="dsph-meta" role="status">
            {t(`status.${status}`)}
          </span>
        )}
        {status === "disconnected" && (
          <button type="button" className="dsph-button" onClick={onReconnect}>
            {t("reconnect")}
          </button>
        )}
      </div>
      {failure !== null && (
        <p className="dsph-meta" data-tone="danger" role="alert" data-dsph-failure="">
          {failure}
        </p>
      )}
      {pool !== null && pool.phones.length === 0 && <p className="dsph-meta">{t("empty")}</p>}
      {botId !== null &&
        pool?.phones.map((phone) => (
          <PhoneCard
            key={phone.id}
            t={t}
            phone={phone}
            bot={{ botId, exit }}
            busy={busy}
            onAct={onAct}
          />
        ))}
      {pool !== null && pool.waiting.length > 0 && (
        <section className="dsph-card" data-dsph-waiting="">
          <span className="dsph-name">{t("waiting")}</span>
          {pool.waiting.map((entry) => (
            <div key={entry.botId} className="dsph-line">
              <span className="dsph-meta">
                {entry.bot}: {entry.reason}
              </span>
              <span className="dsph-spacer" />
              <button
                type="button"
                className="dsph-button"
                disabled={busy}
                onClick={() => onAct({ type: "decline", botId: entry.botId })}
              >
                {t("decline")}
              </button>
            </div>
          ))}
        </section>
      )}
    </>
  )
}
