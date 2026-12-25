export const MANAGED_WAITS_CSS = `
.dshb-mw {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0 var(--dsh-composer-side-clearance, 16px);
}
.dshb-mw-frame {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  margin-bottom: 8px;
  width: 100%;
  max-width: var(--dsh-composer-card-max-width, 760px);
  border: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-panel);
  background: var(--dsw-specific-input-major);
  box-shadow: var(--dsw-elevation-soft);
  color: var(--dsw-alias-label-primary);
  overflow: hidden;
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
.dshb-mw-rows {
  flex: none;
  margin: 0;
  padding: 0;
  list-style: none;
}
.dshb-mw-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 2px 8px 2px 12px;
}
.dshb-mw-item + .dshb-mw-item { border-top: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-border-l4); }
.dshb-mw-row-toggle {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 36px;
  padding: 6px;
  border: 0;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.dshb-mw-chevron {
  flex: none;
  display: inline-flex;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mw-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}
.dshb-mw-waiting {
  flex: none;
  font-size: 13px;
  line-height: 20px;
  color: var(--dsw-alias-label-secondary);
}
.dshb-mw-open {
  flex: none;
  min-height: 28px;
  padding: 0 10px;
  border: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md);
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 20px;
  cursor: pointer;
}
@media (hover: hover) {
  .dshb-mw-row-toggle:hover,
  .dshb-mw-open:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dshb-mw-row-toggle:focus-visible,
.dshb-mw-open:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dshb-mw-card {
  --dshb-mw-card-height: min(50vh, 420px);
  flex: none;
  min-height: 0;
  max-height: var(--dshb-mw-card-height);
  border-top: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-border-l4);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.dshb-mw .dshb-mw-card [data-conversation-content] {
  min-height: 0;
  --dsh-composer-side-clearance: -8px;
  --dsh-chat-content-width: 100%;
  --dsh-composer-card-max-width: 100%;
}
.dshb-mw .dshb-mw-card [data-conversation-content] [data-conversation-scroll] {
  margin-right: 0;
  overflow: visible;
  scrollbar-gutter: auto;
}
.dshb-mw .dshb-mw-card [data-conversation-content] [data-composer-seat] {
  position: static;
  background: none;
  --dsh-composer-text-max-height: calc(var(--dshb-mw-card-height) - 130px);
}
@media (pointer: coarse) {
  .dshb-mw-row-toggle,
  .dshb-mw-open { min-height: 44px; }
}
@media (max-width: 420px) {
  .dshb-mw-waiting { display: none; }
  .dshb-mw-row { padding-right: 6px; }
  .dshb-mw-open { padding: 0 8px; }
}
`
