export const MARKDOWN_CSS = `
.dshb-md-table {
  margin: 8px 0;
  overflow-x: auto;
}
.dshb-md-table table {
  border-collapse: collapse;
  font-size: 13px;
  line-height: 20px;
}
.dshb-md-table th,
.dshb-md-table td {
  padding: 4px 8px;
  border: 0.5px solid var(--dsw-alias-border-l2);
  text-align: left;
  vertical-align: top;
}
.dshb-md-table th {
  background: var(--dsw-alias-markdown-code-block);
  color: var(--dsw-alias-label-secondary);
  font-weight: 500;
}
.dshb-md-table code {
  font-family: var(--dsw-font-mono, ui-monospace, monospace);
  font-size: 0.9em;
}
.dshb-mv-markdown img,
.dshb-files-markdown img,
.dshb-release-markdown img {
  max-width: 100%;
  height: auto;
}
.dshb-mv-markdown s,
.dshb-files-markdown s,
.dshb-release-markdown s {
  color: var(--dsw-alias-label-tertiary);
}
`
