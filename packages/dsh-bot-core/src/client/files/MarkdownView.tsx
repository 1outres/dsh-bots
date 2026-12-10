import { type CSSProperties, Fragment, type ReactNode, useMemo } from "react"
import { inlineNodes, type MarkdownAlign, type MarkdownNode, markdownNodes } from "../markdown"

export type NoteLinkRenderer = (link: Extract<MarkdownNode, { kind: "note" }>) => ReactNode

export type MarkdownCode = Extract<MarkdownNode, { kind: "code" }>

export type CodeRenderer = (code: MarkdownCode) => ReactNode

interface RenderEnv {
  readonly noteLink?: NoteLinkRenderer
  readonly code?: CodeRenderer
}

export interface MarkdownViewProps {
  readonly source: string
  readonly noteLink?: NoteLinkRenderer
  readonly code?: CodeRenderer
  readonly breaks?: boolean
}

export function MarkdownView({ source, noteLink, code, breaks }: MarkdownViewProps) {
  const nodes = useMemo(
    () => markdownNodes(source, { noteLinks: noteLink !== undefined, breaks: breaks === true }),
    [source, noteLink, breaks],
  )
  return <>{renderNodes(nodes, { noteLink, code })}</>
}

export function InlineMarkdown({
  source,
  noteLink,
}: {
  readonly source: string
  readonly noteLink?: NoteLinkRenderer
}) {
  const nodes = useMemo(
    () => inlineNodes(source, { noteLinks: noteLink !== undefined }),
    [source, noteLink],
  )
  return <>{renderNodes(nodes, { noteLink })}</>
}

function renderNodes(nodes: readonly MarkdownNode[], env: RenderEnv): ReactNode {
  return nodes.map((node, index) => <Fragment key={index}>{renderNode(node, env)}</Fragment>)
}

function renderNode(node: MarkdownNode, env: RenderEnv): ReactNode {
  const { noteLink } = env
  switch (node.kind) {
    case "heading": {
      const Tag = `h${node.level}` as const
      return <Tag>{renderNodes(node.children, env)}</Tag>
    }
    case "paragraph":
      return <p>{renderNodes(node.children, env)}</p>
    case "code":
      return env.code !== undefined ? (
        env.code(node)
      ) : (
        <pre>
          <code className={node.language === undefined ? undefined : `language-${node.language}`}>
            {node.text}
          </code>
        </pre>
      )
    case "list": {
      const items = node.items.map((item, index) => <li key={index}>{renderNodes(item, env)}</li>)
      return node.ordered ? <ol start={node.start}>{items}</ol> : <ul>{items}</ul>
    }
    case "quote":
      return <blockquote>{renderNodes(node.blocks, env)}</blockquote>
    case "table":
      return (
        <div className="dshb-md-table">
          <table>
            <thead>
              <tr>
                {node.head.map((cell, index) => (
                  <th key={index} style={alignStyle(node.align[index])}>
                    {renderNodes(cell, env)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {node.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} style={alignStyle(node.align[cellIndex])}>
                      {renderNodes(cell, env)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case "rule":
      return <hr />
    case "text":
      return node.text
    case "inlineCode":
      return <code>{node.text}</code>
    case "strong":
      return <strong>{renderNodes(node.children, env)}</strong>
    case "em":
      return <em>{renderNodes(node.children, env)}</em>
    case "strike":
      return <s>{renderNodes(node.children, env)}</s>
    case "link":
      return node.href === undefined ? (
        <span>{renderNodes(node.children, env)}</span>
      ) : (
        <a href={node.href} target="_blank" rel="noopener noreferrer">
          {renderNodes(node.children, env)}
        </a>
      )
    case "image":
      return node.src === undefined ? (
        node.alt
      ) : (
        <img src={node.src} alt={node.alt} title={node.title} />
      )
    case "note":
      return noteLink === undefined
        ? `[[${node.target}${node.text === undefined ? "" : `|${node.text}`}]]`
        : noteLink(node)
    case "break":
      return <br />
  }
}

function alignStyle(align: MarkdownAlign | undefined): CSSProperties | undefined {
  return align === undefined ? undefined : { textAlign: align }
}
