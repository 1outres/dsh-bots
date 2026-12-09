import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseSync } from "oxc-parser"

interface Node {
  readonly type: string
  readonly [key: string]: unknown
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { type?: unknown }).type === "string"

function walk(value: unknown, visit: (node: Node) => void): void {
  if (Array.isArray(value)) {
    for (const item of value) walk(item, visit)
    return
  }
  if (!isNode(value)) return
  visit(value)
  for (const [key, child] of Object.entries(value)) {
    if (key === "type" || key === "start" || key === "end") continue
    walk(child, visit)
  }
}

function programOf(file: string): Node {
  return parseSync(file, readFileSync(file, "utf8"), { lang: "ts", sourceType: "module" })
    .program as unknown as Node
}

function literalText(node: unknown): string | undefined {
  if (!isNode(node)) return undefined
  if (node.type !== "Literal") return undefined
  return typeof node.value === "string" ? node.value : undefined
}

function memberNames(members: unknown): string[] {
  if (!Array.isArray(members)) return []
  return members.flatMap((member) => {
    if (!isNode(member) || member.type !== "TSPropertySignature") return []
    const key = member.key
    if (!isNode(key) || key.type !== "Identifier") return []
    return typeof key.name === "string" ? [key.name] : []
  })
}

export function injectProblems(directory: string): string[] {
  const file = join(directory, "src", "index.ts")
  const program = programOf(file)
  const declared: string[] = []
  const injected: string[] = []
  let foundInject = false
  let foundHost = false
  walk(program, (node) => {
    if (node.type === "TSInterfaceDeclaration" && node.id !== undefined) {
      const id = node.id
      if (isNode(id) && id.name === "HostServices") {
        foundHost = true
        declared.push(
          ...memberNames(node.body !== undefined && isNode(node.body) ? node.body.body : undefined),
        )
      }
    }
    if (node.type !== "ExportNamedDeclaration" || !isNode(node.declaration)) return
    const declaration = node.declaration
    if (declaration.type !== "VariableDeclaration" || !Array.isArray(declaration.declarations))
      return
    for (const declarator of declaration.declarations) {
      if (!isNode(declarator) || !isNode(declarator.id) || declarator.id.name !== "inject") continue
      foundInject = true
      const init = declarator.init
      if (!isNode(init) || init.type !== "ArrayExpression" || !Array.isArray(init.elements))
        continue
      for (const element of init.elements) {
        const text = literalText(element)
        if (text !== undefined) injected.push(text)
      }
    }
  })
  if (!foundHost) return []
  const problems = declared
    .filter((name) => !injected.includes(name))
    .map((name) => `src/index.ts inject does not list "${name}", which HostServices declares`)
  if (!foundInject) problems.unshift("src/index.ts does not export const inject = [...]")
  return problems
}

interface GatewayNames {
  readonly fields: readonly string[]
  readonly methods: readonly string[]
}

function setMembers(node: Node | undefined): string[] {
  if (node === undefined || node.type !== "NewExpression") return []
  const args = node.arguments
  if (!Array.isArray(args) || args.length === 0) return []
  const first = args[0]
  if (!isNode(first) || first.type !== "ArrayExpression" || !Array.isArray(first.elements))
    return []
  return first.elements.flatMap((element) => {
    const text = literalText(element)
    return text === undefined ? [] : [text]
  })
}

function classMethodNames(node: Node): string[] {
  const body = node.body
  if (!isNode(body) || !Array.isArray(body.body)) return []
  return body.body.flatMap((member) => {
    if (!isNode(member) || member.type !== "MethodDefinition" || !isNode(member.key)) return []
    const key = member.key
    if (key.type !== "Identifier" && key.type !== "PrivateIdentifier") return []
    return typeof key.name === "string" ? [key.name] : []
  })
}

export function gatewayReservedNames(source: string, file: string): GatewayNames {
  const program = parseSync(file, source, { lang: "ts", sourceType: "module" })
    .program as unknown as Node
  let fields: string[] = []
  let methods: string[] = []
  walk(program, (node) => {
    if (
      node.type === "VariableDeclarator" &&
      isNode(node.id) &&
      node.id.name === "REMOTE_NAMESPACE_FIELDS"
    ) {
      fields = setMembers(isNode(node.init) ? node.init : undefined)
    }
    if (
      node.type === "ClassDeclaration" &&
      isNode(node.id) &&
      node.id.name === "RemoteNamespaceService"
    ) {
      methods = classMethodNames(node)
    }
  })
  if (fields.length === 0) throw new Error(`${file} has no REMOTE_NAMESPACE_FIELDS`)
  if (methods.length === 0) throw new Error(`${file} has no RemoteNamespaceService methods`)
  return { fields, methods }
}
