export const MAIN_VIEW_CSS = `
.dshb-mv {
  --dshb-mv-tail-clearance: 44px;
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  padding: 24px calc(var(--dsh-composer-side-clearance, 16px) + 16px) 32px;
  box-sizing: border-box;
}
.dshb-mv-column {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: var(--dsh-chat-content-width, 760px);
  margin: 0 auto;
  box-sizing: border-box;
  padding-right: var(--dshb-mv-tail-clearance);
  font-size: var(--dsh-content-font-size, 14px);
  line-height: calc(22px + var(--dsh-content-font-delta, 0px));
  color: var(--dsw-alias-label-primary);
}
.dshb-mv-column:focus { outline: none; }
.dshb-mv-column:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 4px; border-radius: 2px; }
.dshb-mv-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 8px 0;
  text-align: center;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-skeleton {
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: var(--dsh-chat-content-width, 760px);
  margin: 0 auto;
}
.dshb-mv-skeleton-bubble {
  display: block;
  height: 48px;
  border-radius: var(--dsw-radius-xl, 20px);
  background: var(--dsw-alias-bg-layer-1);
  animation: dshb-mv-skeleton-pulse 1.6s ease-in-out infinite;
}
.dshb-mv-skeleton-bubble[data-side="bot"] { width: 60%; align-self: flex-start; }
.dshb-mv-skeleton-bubble[data-side="person"] { width: 40%; align-self: flex-end; }
.dshb-mv-skeleton-bubble[data-size="long"] { height: 72px; }
.dshb-mv-skeleton-bubble[data-size="short"] { width: 28%; }
@keyframes dshb-mv-skeleton-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .dshb-mv-skeleton-bubble { animation: none; }
}
.dshb-mv-beginning {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px 0 16px;
}
.dshb-mv-beginning-name { margin: 0; font-size: 16px; line-height: 24px; font-weight: 500; }
.dshb-mv-earlier-failed { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 8px 0; }
.dshb-mv-earlier-failed .dshb-ui-error { margin: 0; }
.dshb-mv-day {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 20px 0 8px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-day::before, .dshb-mv-day::after {
  content: "";
  flex: 1;
  border-top: 0.5px solid var(--dsw-alias-border-l3);
}
.dshb-mv-unread {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 20px 0 8px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-state-business-primary);
}
.dshb-mv-unread::before, .dshb-mv-unread::after {
  content: "";
  flex: 1;
  border-top: 0.5px solid var(--dsw-alias-state-business-primary);
}
.dshb-mv-meta {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-meta .dshb-ui-tag { align-self: center; }
.dshb-mv-name {
  font-size: 13px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshb-mv-route, .dshb-mv-time { white-space: nowrap; }
.dshb-mv-person {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  margin-top: 16px;
}
.dshb-mv-person .dshb-mv-meta { justify-content: flex-end; padding: 0 4px; }
.dshb-mv-message {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  max-width: min(calc(var(--dsh-chat-content-width, 748px) * 0.702), 82%);
}
.dshb-mv-bubble {
  max-width: 100%;
  box-sizing: border-box;
  padding: 10px 16px;
  border-radius: var(--dsw-radius-xl, 20px);
  background: var(--dsw-specific-bubble);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dshb-mv-bubble a { color: var(--dsw-alias-state-business-primary); }
.dshb-mv-images, .dshb-mv-files { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.dshb-mv-bot .dshb-mv-files { justify-content: flex-start; margin-top: 4px; }
.dshb-mv-thumb {
  display: inline-grid;
  place-items: center;
  overflow: hidden;
  border-radius: var(--dsw-radius-lg, 12px);
  border: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-thumb-host { display: inline-grid; }
.dshb-mv-thumb-host > .dshb-mv-thumb { width: 100%; height: 100%; box-sizing: border-box; }
.dshb-mv-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }
.dshb-mv-thumb[data-state="failed"] { color: var(--dsw-alias-state-error-primary); }
.dshb-mv-file {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  max-width: 260px;
  min-width: 140px;
  box-sizing: border-box;
  padding: 8px 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-specific-input-major, transparent);
  font: inherit;
  text-align: left;
  color: var(--dsw-alias-label-primary);
}
button.dshb-mv-file { cursor: pointer; }
@media (hover: hover) {
  button.dshb-mv-file:hover { background: var(--dsw-alias-interactive-bg-hover); }
}
.dshb-mv-file-name {
  max-width: 100%;
  font-size: 13px;
  line-height: 18px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dshb-mv-file-meta {
  max-width: 100%;
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
button.dshb-mv-thumb { padding: 0; font: inherit; cursor: zoom-in; }
button.dshb-mv-thumb:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
.dshb-mv-presented-image { width: 96px; height: 96px; }
.dshb-mv-presented-image[data-state="loading"] { animation: dshb-mv-pulse 1.6s ease-in-out infinite; }
@keyframes dshb-mv-pulse {
  0%, 100% { opacity: 0.55; }
  50% { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .dshb-mv-presented-image[data-state="loading"] { animation: none; }
}
.dshb-mv-picture { display: flex; flex-direction: column; gap: 4px; margin: 0; max-width: 100%; }
.dshb-mv-picture-button {
  display: block;
  max-width: 100%;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  cursor: zoom-in;
}
.dshb-mv-picture-button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
.dshb-mv-picture-image {
  display: block;
  max-width: 100%;
  max-height: 320px;
  width: auto;
  height: auto;
  border-radius: 12px;
  border: 0.5px solid var(--dsw-alias-border-l2);
}
.dshb-mv-caption { font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.dshb-mv-viewer {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background: var(--dsw-alias-bg-mask-photo);
}
.dshb-mv-viewer:focus { outline: none; }
.dshb-mv-viewer-mask { position: absolute; inset: 0; }
.dshb-mv-viewer-image {
  position: relative;
  z-index: 1;
  display: block;
  max-width: 92vw;
  max-height: 92vh;
  width: auto;
  height: auto;
  border-radius: 12px;
}
.dshb-mv-viewer-close { position: absolute; top: 16px; right: 16px; z-index: 2; }
.dshb-mv-viewer-close .dshb-ui-button[data-variant="icon"] { color: var(--dsw-alias-label-on-color); }
.dshb-mv-bot, .dshb-mv-progress {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  column-gap: 12px;
  margin-top: 16px;
}
.dshb-mv-avatar { display: flex; padding-top: 2px; }
.dshb-mv-bot-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.dshb-mv-reply + .dshb-mv-reply { margin-top: 8px; }
.dshb-mv-markdown { overflow-wrap: anywhere; }
.dshb-mv-markdown > :first-child { margin-top: 0; }
.dshb-mv-markdown > :last-child { margin-bottom: 0; }
.dshb-mv-markdown p, .dshb-mv-markdown ul, .dshb-mv-markdown ol, .dshb-mv-markdown blockquote { margin: 0 0 12px; }
.dshb-mv-markdown h1, .dshb-mv-markdown h2, .dshb-mv-markdown h3, .dshb-mv-markdown h4, .dshb-mv-markdown h5, .dshb-mv-markdown h6 {
  margin: 16px 0 8px;
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
}
.dshb-mv-markdown ul, .dshb-mv-markdown ol { padding-left: 22px; }
.dshb-mv-markdown li + li { margin-top: 2px; }
.dshb-mv-markdown a { color: var(--dsw-alias-state-business-primary); }
.dshb-mv-markdown code { font-family: var(--dsw-font-mono, ui-monospace, monospace); font-size: 0.9em; }
.dshb-mv-markdown .dshb-md-table {
  max-width: 100%;
  overflow-wrap: normal;
  word-break: normal;
}
.dshb-mv-markdown .dshb-md-table[data-overflow-right] {
  -webkit-mask-image: linear-gradient(to right, var(--dsw-alias-label-primary) calc(100% - 28px), transparent);
  mask-image: linear-gradient(to right, var(--dsw-alias-label-primary) calc(100% - 28px), transparent);
}
.dshb-mv-markdown .dshb-md-table table { width: max-content; max-width: none; }
.dshb-mv-markdown .dshb-md-table th,
.dshb-mv-markdown .dshb-md-table td {
  min-width: 100px;
  max-width: min(30vw, 320px);
  overflow-wrap: break-word;
}
.dshb-mv-code {
  margin: 0 0 12px;
  overflow: hidden;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-markdown-code-block);
}
.dshb-mv-code-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 28px;
  padding: 2px 8px 2px 14px;
  background: var(--dsw-alias-markdown-code-block-banner);
  font-size: 11px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary);
}
.dshb-mv-code-language { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshb-mv-code-body {
  margin: 0;
  padding: 12px 16px;
  overflow-x: auto;
  font: var(--dsw-font-markdown-code-block);
  font-family: var(--dsw-font-mono, ui-monospace, monospace);
  overflow-wrap: normal;
  white-space: pre;
}
.dshb-mv-code-body:focus { outline: none; }
.dshb-mv-code-body:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: -2px; }
.dshb-mv-code-body code { font: inherit; }
.dshb-mv-actions { display: flex; align-items: center; gap: 4px; height: 24px; margin-top: -2px; }
.dshb-mv-actions[data-side="end"] { justify-content: flex-end; }
.dshb-mv-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: var(--dsw-radius-sm, 6px);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.dshb-mv-action[data-copied] { color: var(--dsw-alias-state-success-primary); }
.dshb-mv-action:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
@media (hover: hover) {
  .dshb-mv-action:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }
  .dshb-mv-reply .dshb-mv-actions, .dshb-mv-message .dshb-mv-actions { opacity: 0; transition: opacity 80ms ease; }
  .dshb-mv-reply:hover .dshb-mv-actions, .dshb-mv-reply:focus-within .dshb-mv-actions,
  .dshb-mv-message:hover .dshb-mv-actions, .dshb-mv-message:focus-within .dshb-mv-actions { opacity: 1; }
}
.dshb-mv-tail {
  position: sticky;
  bottom: calc(var(--dsh-composer-height, 152px) + 16px);
  z-index: 8;
  display: flex;
  justify-content: flex-end;
  align-self: center;
  width: 100%;
  max-width: var(--dsh-chat-content-width, 760px);
  height: 0;
  pointer-events: none;
}
.dshb-mv-tail-button {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  margin-top: -34px;
  padding: 0;
  border: 0;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l3);
  border-radius: 100px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-button-floating-fill);
  box-shadow: var(--dsw-elevation-panel);
  cursor: pointer;
  pointer-events: auto;
}
.dshb-mv-tail-button:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
@media (hover: hover) {
  .dshb-mv-tail-button:hover { background: var(--dsw-alias-button-floating-hover); }
}
.dshb-mv-tail-count {
  position: absolute;
  top: -6px;
  right: -4px;
  box-sizing: border-box;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: var(--dsw-alias-state-business-primary);
  color: var(--dsw-alias-label-on-color);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}
.dshb-mv-markdown blockquote {
  padding-left: 12px;
  border-left: 2px solid var(--dsw-alias-border-l3);
  color: var(--dsw-alias-label-secondary);
}
.dshb-mv-markdown hr { border: none; border-top: 0.5px solid var(--dsw-alias-border-l3); }
.dshb-mv-note { margin: 4px 0 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-turn {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0 0 40px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-turn-detail {
  flex-basis: 100%;
  margin: 2px 0 0 14px;
  font-size: 11px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-turn-detail > summary { width: fit-content; cursor: pointer; }
.dshb-mv-turn-detail-text {
  display: block;
  margin-top: 4px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary);
}
.dshb-mv-continue {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 8px 0 0 40px;
}
.dshb-mv-continue-error { font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
.dshb-mv-turn-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--dsw-alias-label-caption);
}
.dshb-mv-turn[data-outcome="failed"] { color: var(--dsw-alias-state-error-primary); }
.dshb-mv-turn[data-outcome="failed"] .dshb-mv-turn-dot { background: var(--dsw-alias-state-error-primary); }
.dshb-mv-flow-sep {
  flex: none;
  width: 2px;
  height: 2px;
  margin: 0 8px;
  border-radius: 1px;
  background: var(--dsw-alias-label-caption);
}
.dshb-mv-chevron { display: inline-flex; margin-left: auto; color: var(--dsw-alias-label-tertiary); transition: transform 120ms ease; }
[aria-expanded="true"] > .dshb-mv-chevron { transform: rotate(180deg); }
.dshb-mv-visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; user-select: none; }
.dshb-mv-progress-body { display: flex; flex-direction: column; min-width: 0; }
.dshb-mv-progress-head, .dshb-mv-activity-head {
  display: flex;
  align-items: center;
  min-width: 0;
  min-height: 28px;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  color: var(--dsw-alias-label-secondary);
  text-align: left;
}
button.dshb-mv-progress-head, button.dshb-mv-activity-head { cursor: pointer; border-radius: var(--dsw-radius-sm, 6px); }
button.dshb-mv-progress-head:focus-visible, button.dshb-mv-activity-head:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
@media (hover: hover) {
  button.dshb-mv-progress-head:hover, button.dshb-mv-activity-head:hover { color: var(--dsw-alias-label-primary); }
}
.dshb-mv-progress-text { animation: dshb-mv-pulse 1.8s ease-in-out infinite; }
.dshb-mv-progress[data-paused] .dshb-mv-progress-text { animation: none; }
.dshb-mv-progress-time { color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.dshb-mv-activity { margin-top: 2px; }
.dshb-mv-activity-row { display: flex; align-items: center; gap: 4px; }
.dshb-mv-activity-row .dshb-mv-actions { margin-top: 0; }
.dshb-mv-activity-head { min-height: 24px; color: var(--dsw-alias-label-tertiary); width: fit-content; max-width: 100%; }
.dshb-mv-activity-head .dshb-mv-chevron { margin-left: 6px; }
@media (prefers-reduced-motion: reduce) {
  .dshb-mv-progress-text { animation: none; }
}
.dshb-mv-process { display: flex; flex-direction: column; gap: 2px; margin: 4px 0 4px 4px; min-width: 0; }
.dshb-mv-failure-group { display: flex; flex-direction: column; gap: 2px; margin-left: 4px; }
.dshb-mv-process-text { font-size: var(--dsh-content-font-size-secondary, 13px); color: var(--dsw-alias-label-secondary); padding-left: 22px; }
.dshb-mv-flow > summary { list-style: none; cursor: pointer; }
.dshb-mv-flow > summary::-webkit-details-marker { display: none; }
.dshb-mv-flow-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 24px;
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 24px;
  color: var(--dsw-alias-label-secondary);
  border-radius: var(--dsw-radius-sm, 6px);
}
.dshb-mv-flow-row:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 1px; }
@media (hover: hover) {
  .dshb-mv-flow > .dshb-mv-flow-row:hover { color: var(--dsw-alias-label-primary); }
}
.dshb-mv-flow-icon { display: inline-flex; flex: none; width: 16px; justify-content: center; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-flow-title { flex: none; font-weight: 400; }
.dshb-mv-flow-summary { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-tool[data-state="error"] .dshb-mv-flow-summary { color: var(--dsw-alias-state-error-primary); }
.dshb-mv-tool[data-state="stopped"] .dshb-mv-flow-summary { color: var(--dsw-alias-state-warn-label); }
.dshb-mv-tool[data-state="running"] .dshb-mv-flow-title, .dshb-mv-tool[data-state="preparing"] .dshb-mv-flow-title { animation: dshb-mv-pulse 1.8s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .dshb-mv-tool[data-state="running"] .dshb-mv-flow-title, .dshb-mv-tool[data-state="preparing"] .dshb-mv-flow-title { animation: none; }
}
.dshb-mv-think { margin: 4px 0 4px 22px; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 20px; color: var(--dsw-alias-label-secondary); white-space: pre-wrap; overflow-wrap: anywhere; }
.dshb-mv-subcalls {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 4px 0 2px 22px;
  padding-left: 8px;
  border-left: 0.5px solid var(--dsw-alias-border-l2);
}
.dshb-mv-io {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  column-gap: 14px;
  margin: 4px 0 4px 4px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-markdown-code-block);
  font: var(--dsw-font-markdown-code-block-small);
}
.dshb-mv-io-section {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: subgrid;
  align-items: baseline;
  padding: 12px 16px;
  max-height: 150px;
  overflow-y: auto;
}
.dshb-mv-io-label { position: sticky; top: 0; align-self: start; color: var(--dsw-alias-label-caption); user-select: none; }
.dshb-mv-io-divider { grid-column: 1 / -1; height: 0.5px; background: var(--dsw-alias-border-l2); }
.dshb-mv-io-text { min-width: 0; white-space: pre-wrap; word-break: break-word; color: var(--dsw-alias-label-secondary); }
.dshb-mv-io-text[data-error] { color: var(--dsw-alias-state-error-primary); }
.dshb-mv-notice {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mv-notice-icon { display: inline-flex; flex: none; }
.dshb-mv-notice-text { display: inline-flex; align-items: center; min-width: 0; }
.dshb-mv-notice-kind { flex: none; color: var(--dsw-alias-label-secondary); }
.dshb-mv-notice-summary { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dshb-mv-question, .dshb-mv-approval {
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  max-width: 520px;
  margin-top: 4px;
  padding: 12px 14px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-lg, 12px);
  background: var(--dsw-alias-bg-layer-1);
}
.dshb-mv-question-pending { margin: 4px 0 0; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-question-part { display: flex; flex-direction: column; gap: 4px; }
.dshb-mv-question-part + .dshb-mv-question-part { padding-top: 8px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshb-mv-question-header { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-question-text { margin: 0; font-weight: 500; overflow-wrap: anywhere; }
.dshb-mv-question-hint { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-options { display: flex; flex-direction: column; gap: 4px; margin: 4px 0 0; padding: 0; list-style: none; }
.dshb-mv-option {
  display: grid;
  grid-template-columns: 16px minmax(0, 1fr);
  column-gap: 8px;
  align-items: baseline;
  padding: 6px 10px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-md, 8px);
  color: var(--dsw-alias-label-secondary);
}
.dshb-mv-option-mark { align-self: center; width: 12px; height: 12px; box-sizing: border-box; border: 1px solid var(--dsw-alias-label-caption); border-radius: 50%; }
.dshb-mv-option-mark[data-multiple] { border-radius: 3px; }
.dshb-mv-option-label { grid-column: 2; }
.dshb-mv-option-description { grid-column: 2; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-answer-line { margin: 0; }
.dshb-mv-turn[data-outcome="unanswered"] { margin-left: 40px; }
.dshb-mv-approval-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dshb-mv-approval-connector { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-approval-title { margin: 0; font-size: 14px; line-height: 22px; font-weight: 500; overflow-wrap: anywhere; }
.dshb-mv-approval-buttons { display: flex; justify-content: flex-end; gap: 8px; }
.dshb-mv-approval-decider { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.dshb-mv-approval-error { margin: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
.dshb-mv-undelivered { display: flex; flex-direction: column; gap: 2px; margin-top: 4px; }
.dshb-mv-undelivered-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-state-error-primary);
  cursor: pointer;
}
.dshb-mv-undelivered-head:focus-visible { outline: 2px solid var(--dsw-alias-state-business-primary); outline-offset: 2px; }
.dshb-mv-undelivered-detail { display: flex; flex-direction: column; margin: 0 0 0 20px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dshb-mv-pending-note { color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.dshb-mv-pending-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 0 4px; }
.dshb-mv-pending-error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; }
[data-dshb-main-view-pending] .dshb-mv-bubble, [data-dshb-main-view-pending] .dshb-mv-images, [data-dshb-main-view-pending] .dshb-mv-files { opacity: 0.6; }
[data-dshb-main-view-pending] .dshb-mv-bubble { border: 1px dashed var(--dsw-alias-border-l3); }
@media (max-width: 640px) {
  .dshb-mv { padding: 16px 16px 24px; }
  .dshb-mv-message { max-width: 88%; }
  .dshb-mv-notice { padding: 0 var(--dshb-mv-tail-clearance); }
}
@media (pointer: coarse) {
  .dshb-mv-tail-button { width: 44px; height: 44px; margin-top: -44px; }
  .dshb-mv-action { width: 44px; height: 44px; }
  .dshb-mv-actions { height: auto; min-height: 44px; }
  .dshb-mv-progress-head, .dshb-mv-activity-head, .dshb-mv-flow-row { min-height: 44px; }
  .dshb-mv-thumb-host, button.dshb-mv-thumb, .dshb-mv-presented-image, .dshb-mv-picture-button {
    min-width: 44px;
    min-height: 44px;
  }
  .dshb-mv-file, .dshb-mv-undelivered-head { min-height: 44px; }
  .dshb-mv-viewer-close .dshb-ui-button[data-variant="icon"] { min-width: 44px; min-height: 44px; }
  .dshb-mv-earlier-failed .dshb-ui-button, .dshb-mv-continue .dshb-ui-button { min-height: 44px; }
}
.dshb-session-log {
  position: relative;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  min-height: 0;
  --dsh-chat-content-width: min(calc(100% - 32px), 880px);
  --dsh-composer-side-clearance: 8px;
}
`
