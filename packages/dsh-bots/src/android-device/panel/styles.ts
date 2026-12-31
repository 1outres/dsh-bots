export const SCREEN_CSS = `
.dsnd-screen { position: relative; display: flex; flex-direction: column; gap: 8px; flex: none; }
.dsnd-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-height: 28px; }
.dsnd-status { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsnd-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); }
.dsnd-dot[data-tone='live'] { background: var(--dsw-alias-state-success-primary); }
.dsnd-dot[data-tone='warning'] { background: var(--dsw-alias-state-warn-primary); }
.dsnd-dot[data-tone='agent'] { background: var(--dsw-alias-state-success-primary); }
.dsnd-dot[data-tone='self'], .dsnd-dot[data-tone='stopping'], .dsnd-dot[data-tone='returning'] { background: var(--dsw-alias-state-warn-primary); }
.dsnd-dot[data-tone='other'] { background: var(--dsw-alias-state-business-primary); }
.dsnd-request {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 10px 12px;
  border: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-settings-card-stroke);
  border-radius: var(--dsw-radius-md);
}
.dsnd-request-title { flex: 1 0 100%; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsnd-request-reason { flex: 1 1 160px; font-size: 14px; line-height: 22px; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
.dsnd-keys { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
.dsnd-type { display: flex; flex-direction: column; gap: 4px; }
.dsnd-text {
  box-sizing: border-box;
  width: 100%;
  padding: 6px 10px;
  border: var(--dsh-hairline-width, 0.5px) solid var(--dsw-alias-border-l3);
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  font: inherit;
  font-size: 14px;
  line-height: 22px;
  resize: vertical;
  color: var(--dsw-alias-label-primary);
}
.dsnd-text:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dsnd-screen[data-self] .dsnd-stage { outline: 2px solid var(--dsw-alias-state-warn-primary); outline-offset: -2px; }
.dsnd-spacer { flex: 1 1 auto; }
.dsnd-time { font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-tertiary); }
.dsnd-detail { margin: 0; font-size: 12px; line-height: 18px; overflow-wrap: anywhere; color: var(--dsw-alias-state-warn-label); }
.dsnd-spoken { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.dsnd-stage {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 240px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-markdown-code-block);
  overflow: hidden;
}
.dsnd-stage[data-secure] { min-height: 0; }
.dsnd-outline { display: flex; flex-direction: column; gap: 4px; }
.dsnd-outline-note { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.dsnd-elements { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
.dsnd-elements[data-dim] { opacity: 0.6; }
.dsnd-element { box-sizing: border-box; display: block; width: 100%; padding: 4px 10px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; font: inherit; font-size: 14px; line-height: 22px; text-align: start; overflow-wrap: anywhere; color: var(--dsw-alias-label-primary); }
button.dsnd-element { box-shadow: inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsw-alias-border-l3); }
button.dsnd-element:enabled { cursor: pointer; }
button.dsnd-element:hover:enabled { background: var(--dsw-alias-interactive-bg-hover); }
button.dsnd-element:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.dsnd-picture { display: block; width: auto; height: auto; max-width: 100%; max-height: calc(var(--dsnd-max-height, 80vh) - 128px); object-fit: contain; }
.dsnd-screen[data-self] .dsnd-picture { max-height: max(320px, calc(var(--dsnd-max-height, 80vh) - 312px)); }
.dsnd-stage[data-secure] .dsnd-picture { max-height: 160px; }
.dsnd-screen[data-self] .dsnd-stage[data-secure] .dsnd-picture { max-height: 240px; }
.dsnd-picture[data-touch] { cursor: pointer; touch-action: none; user-select: none; }
.dsnd-picture[data-dim] { opacity: 0.4; }
.dsnd-empty { padding: 16px; font-size: 14px; line-height: 22px; text-align: center; text-wrap: balance; white-space: pre-line; color: var(--dsw-alias-label-tertiary); }
.dsnd-button {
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
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.dsnd-button:disabled { opacity: 0.5; cursor: default; }
.dsnd-primary { box-shadow: none; background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground); }
.dsnd-primary:hover:enabled { background: var(--dsw-alias-button-primary-hover); }
.dsnd-button:not(.dsnd-primary):hover:enabled { background: var(--dsw-alias-interactive-bg-hover); }
.dsnd-button:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
`
