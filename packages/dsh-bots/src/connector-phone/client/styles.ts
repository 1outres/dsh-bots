export const PANEL_CSS = `
.dsph-panel { box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; width: min(440px, var(--dsph-max-width, 100%)); max-height: var(--dsph-max-height, none); padding: 12px 16px 16px; overflow-y: auto; }
.dsph-tabs { flex: none; display: flex; gap: 4px; border-bottom: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-border-l3); }
.dsph-tab {
  padding: 4px 8px 8px;
  border: none;
  border-bottom: 2px solid transparent;
  background: transparent;
  font: inherit;
  font-size: 14px;
  line-height: 22px;
  color: var(--dsw-alias-label-secondary);
  cursor: pointer;
}
.dsph-tab[aria-selected='true'] { border-bottom-color: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-label-primary); }
.dsph-tab:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dsph-body { flex: none; display: flex; flex-direction: column; gap: 12px; }
.dsph-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.dsph-spacer { flex: 1 1 auto; }
.dsph-heading { margin: 0; font-size: 14px; line-height: 22px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dsph-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-md);
  overflow-wrap: anywhere;
}
.dsph-card[data-mine] { border-color: var(--dsw-alias-state-business-primary); }
.dsph-name { font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); }
.dsph-meta { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsph-meta[data-tone='warning'] { color: var(--dsw-alias-state-warn-label); }
.dsph-meta[data-tone='danger'] { color: var(--dsw-alias-state-error-primary); }
.dsph-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.dsph-dot[data-tone='success'] { background: var(--dsw-alias-state-success-primary); }
.dsph-dot[data-tone='warning'] { background: var(--dsw-alias-state-warn-primary); }
.dsph-button {
  box-sizing: border-box;
  height: 28px;
  padding: 0 10px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3);
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.dsph-button:hover:enabled { background: var(--dsw-alias-interactive-bg-hover); }
.dsph-button:disabled { opacity: 0.5; cursor: default; }
.dsph-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dsph-button[data-primary] {
  box-shadow: none;
  background: var(--dsw-alias-button-primary-fill);
  color: var(--dsw-alias-label-primary-foreground);
}
.dsph-button[data-primary]:hover:enabled { background: var(--dsw-alias-button-primary-hover); }
`
