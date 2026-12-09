import type { MarkdownCode } from "../files/MarkdownView"
import type { Translate } from "../types"
import { clipboardWritable } from "../ui/CopyButton"
import { CopyAction } from "./CopyAction"

export function CodeBlockView({ t, code }: { readonly t: Translate; readonly code: MarkdownCode }) {
  return (
    <div className="dshb-mv-code">
      {(code.language !== undefined || clipboardWritable()) && (
        <div className="dshb-mv-code-banner">
          <span className="dshb-mv-code-language">{code.language}</span>
          <CopyAction t={t} text={code.text} />
        </div>
      )}
      <pre
        className="dshb-mv-code-body"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: -
        tabIndex={0}
      >
        <code>{code.text}</code>
      </pre>
    </div>
  )
}
