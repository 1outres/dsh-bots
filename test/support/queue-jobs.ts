import { type Node, type SourceFile, SyntaxKind } from "typescript/unstable/ast"
import { API, type Checker, type Type } from "typescript/unstable/sync"

interface Fields {
  readonly expression?: Node
  readonly arguments?: readonly Node[]
  readonly name?: Node
  readonly body?: Node
  readonly parameters?: readonly Node[]
  readonly initializer?: Node
  readonly text?: string
}

const fields = (node: Node) => node as Node & Fields

const FUNCTIONS = new Set<SyntaxKind>([
  SyntaxKind.ArrowFunction,
  SyntaxKind.FunctionExpression,
  SyntaxKind.FunctionDeclaration,
])

const STORAGE = "packages/dsh-bot-core/src/host/"

const WRITES: readonly {
  readonly type: string
  readonly file: string
  readonly methods: readonly string[]
}[] = [
  { type: "BotTable", file: `${STORAGE}registry.ts`, methods: ["put", "delete"] },
  { type: "SpaceBlobIo", file: `${STORAGE}spaces/blobs.ts`, methods: ["write", "delete"] },
]

function children(node: Node): Node[] {
  const found: Node[] = []
  node.forEachChild(
    (child) => {
      found.push(child)
      return undefined
    },
    (nodes) => {
      found.push(...nodes)
      return undefined
    },
  )
  return found
}

function walk(node: Node, visit: (node: Node) => boolean): void {
  if (!visit(node)) return
  for (const child of children(node)) walk(child, visit)
}

const identifier = (node: Node | undefined) =>
  node !== undefined && node.kind === SyntaxKind.Identifier ? fields(node).text : undefined

function declaredAs(checker: Checker, node: Node, name: string, file: string): boolean {
  const type: Type | undefined = checker.getTypeAtLocation(node)
  const symbol = type?.getSymbol() ?? type?.getAliasSymbol()
  if (symbol?.name !== name) return false
  return symbol.declarations.some((declaration) =>
    String(declaration.path).toLowerCase().endsWith(file.toLowerCase()),
  )
}

function localFunctions(source: SourceFile): Map<string, Node> {
  const found = new Map<string, Node>()
  walk(source, (node) => {
    const { name, initializer } = fields(node)
    if (node.kind === SyntaxKind.FunctionDeclaration && identifier(name) !== undefined) {
      found.set(identifier(name) as string, node)
    }
    if (node.kind === SyntaxKind.VariableDeclaration && initializer !== undefined) {
      const named = identifier(name)
      if (named !== undefined && FUNCTIONS.has(initializer.kind)) found.set(named, initializer)
    }
    return true
  })
  return found
}

function settledBy(job: Node): Node[] {
  const body = fields(job).body
  if (body === undefined) return []
  const found: Node[] = []
  if (body.kind === SyntaxKind.CallExpression) found.push(body)
  walk(body, (node) => {
    if (node !== body && FUNCTIONS.has(node.kind)) return false
    const { expression } = fields(node)
    if (node.kind === SyntaxKind.AwaitExpression && expression !== undefined) found.push(expression)
    if (
      node.kind === SyntaxKind.ReturnStatement &&
      expression?.kind === SyntaxKind.CallExpression
    ) {
      found.push(expression)
    }
    return true
  })
  return found
}

function wrapperOf(
  job: Node | undefined,
): { readonly name: string; readonly index: number } | undefined {
  const named = identifier(job)
  if (job === undefined || named === undefined) return undefined
  for (let at: Node | undefined = job.parent; at !== undefined; at = at.parent) {
    if (!FUNCTIONS.has(at.kind)) continue
    const index = (fields(at).parameters ?? []).findIndex(
      (parameter) => identifier(fields(parameter).name) === named,
    )
    if (index < 0) continue
    const holder = at.parent
    const holderName =
      holder?.kind === SyntaxKind.VariableDeclaration ? identifier(fields(holder).name) : undefined
    return holderName === undefined ? undefined : { name: holderName, index }
  }
  return undefined
}

export interface QueueJobChecker {
  problems(file: string): string[]
  jobs(): number
  close(): void
}

export function createQueueJobChecker(root: string, projects: readonly string[]): QueueJobChecker {
  const api = new API({ cwd: root })
  const snapshot = api.updateSnapshot({ openProjects: [...projects] })
  let jobs = 0
  return {
    problems(file) {
      const project = snapshot.getDefaultProjectForFile(file)
      const source = project?.program.getSourceFile(file)
      if (project === undefined || source === undefined) throw new Error(`${file} is in no project`)
      const { checker } = project
      const functions = localFunctions(source)
      const lineOf = (node: Node) => source.text.slice(0, node.getStart(source)).split("\n").length
      const text = (node: Node) => node.getText(source).replace(/\s+/g, " ")
      const problems: string[] = []
      const checked = new Set<Node>()
      const isWrite = (call: Node) => {
        const callee = fields(call).expression
        if (callee?.kind !== SyntaxKind.PropertyAccessExpression) return false
        const method = identifier(fields(callee).name)
        const receiver = fields(callee).expression
        if (method === undefined || receiver === undefined) return false
        return WRITES.some(
          (write) =>
            write.methods.includes(method) && declaredAs(checker, receiver, write.type, write.file),
        )
      }
      const check = (job: Node) => {
        if (checked.has(job)) return
        checked.add(job)
        for (const settled of settledBy(job)) {
          if (settled.kind === SyntaxKind.CallExpression) {
            if (isWrite(settled)) continue
            const callee = fields(settled).expression
            if (callee !== undefined && text(callee) === "Promise.all") {
              problems.push(
                `${lineOf(settled)}: waits on Promise.all; write one record after another`,
              )
              continue
            }
            const local = functions.get(identifier(callee) ?? "")
            if (local !== undefined) {
              check(local)
              continue
            }
          }
          problems.push(`${lineOf(settled)}: waits on ${text(settled)}`)
        }
      }
      const inline = (call: Node, job: Node | undefined) => {
        jobs += 1
        if (job !== undefined && FUNCTIONS.has(job.kind)) check(job)
        else problems.push(`${lineOf(call)}: pass the queue an inline job`)
      }
      const wrappers = new Map<string, number>()
      walk(source, (node) => {
        if (node.kind !== SyntaxKind.CallExpression) return true
        const callee = fields(node).expression
        if (callee?.kind !== SyntaxKind.PropertyAccessExpression) return true
        if (identifier(fields(callee).name) !== "run") return true
        const receiver = fields(callee).expression
        if (receiver === undefined) return true
        if (!declaredAs(checker, receiver, "WriteQueue", `${STORAGE}storage/lifetime.ts`))
          return true
        const job = fields(node).arguments?.[0]
        const wrapper = wrapperOf(job)
        if (wrapper === undefined) inline(node, job)
        else wrappers.set(wrapper.name, wrapper.index)
        return true
      })
      walk(source, (node) => {
        if (node.kind !== SyntaxKind.CallExpression) return true
        const index = wrappers.get(identifier(fields(node).expression) ?? "")
        if (index !== undefined) inline(node, fields(node).arguments?.[index])
        return true
      })
      return problems
    },
    jobs: () => jobs,
    close: () => api.close(),
  }
}
