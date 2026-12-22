export const MAIN_COMPOSER_CSS = `
.dshb-mc {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 0 var(--dsh-composer-side-clearance, 16px) 12px;
}
.dshb-mc-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  max-width: var(--dsh-composer-card-max-width, 760px);
  margin-bottom: 6px;
  padding: 4px 4px 4px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 18px;
}
.dshb-mc-notice > span {
  flex: 1;
  min-width: 0;
}
.dshb-mc-status {
  box-sizing: border-box;
  width: 100%;
  max-width: var(--dsh-composer-card-max-width, 760px);
  margin: 0 0 6px;
  padding: 4px 10px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 18px;
}
.dshb-mc-icon {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: var(--dsw-radius-sm);
  background: transparent;
  color: var(--dsw-alias-label-tertiary);
  cursor: pointer;
}
.dshb-mc-card {
  box-sizing: border-box;
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: var(--dsh-composer-card-max-width, 760px);
  padding-top: 8px;
  border: 0;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
  border-radius: var(--dsw-radius-panel);
  background: var(--dsw-specific-input-major);
  box-shadow: var(--dsw-elevation-soft);
  font-size: var(--dsh-content-font-size, 14px);
  line-height: calc(24px + var(--dsh-content-font-delta, 0px));
  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);
  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);
}
.dshb-mc-drop {
  position: absolute;
  inset: 0;
  z-index: 1;
  display: grid;
  place-items: center;
  border: 1px dashed var(--dsw-alias-state-business-primary);
  border-radius: var(--dsw-radius-panel);
  background: color-mix(in srgb, var(--dsw-specific-input-major) 88%, transparent);
  color: var(--dsw-alias-state-business-primary);
  font-size: 13px;
  line-height: 20px;
  font-weight: 500;
  pointer-events: none;
}
@media (pointer: coarse) {
  .dshb-mc-card {
    font-size: max(16px, var(--dsh-content-font-size, 14px));
  }
}
.dshb-mc-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 8px;
  margin: 0;
  padding: 8px 14px 0;
  list-style: none;
}
.dshb-mc-chip {
  position: relative;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  width: 56px;
  height: 56px;
  border-radius: var(--dsw-radius-md);
  background: var(--dsw-specific-selector);
  font-size: 12px;
  line-height: 16px;
  color: var(--dsw-alias-label-secondary);
}
.dshb-mc-chip[data-kind="file"] {
  width: auto;
  min-width: 112px;
  max-width: 220px;
  padding: 0 32px 0 12px;
}
.dshb-mc-chip[data-status="failed"] {
  outline: 1px solid var(--dsw-alias-state-error-primary);
}
.dshb-mc-thumb {
  width: 100%;
  height: 100%;
  border-radius: inherit;
  object-fit: cover;
}
.dshb-mc-chip-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.dshb-mc-chip-name,
.dshb-mc-chip-meta {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.dshb-mc-chip-name {
  color: var(--dsw-alias-label-primary);
}
.dshb-mc-chip-meta,
.dshb-mc-chip-state {
  color: var(--dsw-alias-label-tertiary);
}
.dshb-mc-chip-state[data-tone="error"] {
  color: var(--dsw-alias-state-error-primary);
}
.dshb-mc-chip[data-kind="image"] .dshb-mc-chip-state {
  position: absolute;
  inset: auto 0 0;
  padding: 0 4px;
  border-radius: 0 0 var(--dsw-radius-md) var(--dsw-radius-md);
  background: var(--dsw-alias-interactive-bg-hover-solid);
  text-align: center;
}
.dshb-mc-chip-remove {
  position: absolute;
  top: -8px;
  right: -8px;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.dshb-mc-chip-remove::before {
  content: "";
  position: absolute;
  inset: 4px;
  border-radius: 999px;
  background: var(--dsw-alias-interactive-bg-hover-solid);
  box-shadow: 0 0 0 1px var(--dsw-specific-input-major);
}
.dshb-mc-chip-remove > svg {
  position: relative;
}
@media (hover: hover) {
  .dshb-mc-chip-remove:hover::before {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dshb-mc-failures {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding: 0 14px;
  list-style: none;
}
.dshb-mc-failure {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-state-error-primary);
}
.dshb-mc-failure-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}
.dshb-mc-retry {
  flex: none;
  min-height: 32px;
  padding: 0 12px;
  border: none;
  border-radius: 999px;
  background: var(--dsw-specific-selector);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  cursor: pointer;
}
@media (hover: hover) {
  .dshb-mc-retry:hover {
    background: var(--dsw-alias-interactive-bg-hover-solid);
  }
}
.dshb-mc-scroll {
  max-height: min(var(--dsh-composer-text-max-height, 336px), var(--dshb-mc-max-height, 336px));
  overflow-y: auto;
  margin-right: 4px;
}
.dshb-mc-input {
  display: block;
  box-sizing: border-box;
  width: 100%;
  min-height: 36px;
  margin: 0;
  padding: 4px 8px 0 14px;
  border: none;
  outline: none;
  resize: none;
  overflow: hidden;
  field-sizing: content;
  background: transparent;
  font-family: var(--dsw-font-family);
  font-size: inherit;
  line-height: inherit;
  color: var(--dsw-alias-label-primary);
  caret-color: var(--dsw-alias-state-business-primary);
}
.dshb-mc[data-variant="hero"] .dshb-mc-input {
  min-height: 52px;
}
.dshb-mc-input::placeholder {
  color: var(--dsw-alias-label-caption);
}
.dshb-mc-input:disabled {
  color: var(--dsw-alias-label-tertiary);
  cursor: not-allowed;
}
.dshb-mc-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 8px 8px;
}
.dshb-mc-add {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 999px;
  background: var(--dsw-specific-selector);
  color: var(--dsw-alias-label-primary);
  cursor: pointer;
}
.dshb-mc-add:disabled {
  opacity: 0.5;
  cursor: default;
}
@media (hover: hover) {
  .dshb-mc-add:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-solid);
  }
  .dshb-mc-primary:hover:not(:disabled) {
    background: var(--dsw-alias-button-info-hover);
  }
  .dshb-mc-stop:hover:not(:disabled) {
    background: var(--dsw-alias-interactive-bg-hover-solid);
  }
}
.dshb-mc-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
.dshb-mc-waiting {
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  line-height: 18px;
  white-space: nowrap;
}
.dshb-mc-primary,
.dshb-mc-stop {
  display: grid;
  place-items: center;
  flex: none;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 999px;
  cursor: pointer;
}
.dshb-mc-primary {
  background: var(--dsw-alias-button-info-fill);
  color: var(--dsw-alias-label-on-color);
}
.dshb-mc-stop {
  background: var(--dsw-specific-selector);
  color: var(--dsw-alias-label-primary);
}
.dshb-mc-stop:disabled {
  opacity: 0.5;
  cursor: default;
}
.dshb-mc-primary:disabled {
  opacity: 0.4;
  cursor: default;
}
.dshb-mc-primary[data-sending]:disabled {
  opacity: 1;
  cursor: progress;
}
@media (pointer: coarse) {
  .dshb-mc-actions {
    gap: 12px;
  }
  .dshb-mc-add,
  .dshb-mc-primary,
  .dshb-mc-stop {
    position: relative;
  }
  .dshb-mc-add::after,
  .dshb-mc-primary::after,
  .dshb-mc-stop::after {
    content: "";
    position: absolute;
    inset: -6px;
    border-radius: 999px;
  }
  .dshb-mc-chip-remove {
    top: -18px;
    right: -18px;
    width: 44px;
    height: 44px;
  }
  .dshb-mc-chip-remove::before {
    inset: 14px;
  }
}
`
