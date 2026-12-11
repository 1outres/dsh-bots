import { assertSupportedJsonSchema } from "@deepseek-ai/dsh-tools"

export type SchemaNode = { readonly [keyword: string]: unknown }

const TEXT = new Set(["description", "title"])
const ANNOTATIONS = new Set(["description", "title", "default", "examples"])
const KEPT = new Set(["type", "properties", "required", "enum", "const", "items"])

const TYPE_NAMES = ["object", "array", "string", "number", "integer", "boolean", "null"] as const

type TypeName = (typeof TYPE_NAMES)[number]

const SCALAR_TYPES: readonly TypeName[] = ["string", "number", "integer", "boolean", "null"]

const KEYWORDS_OF_TYPE: Readonly<Record<TypeName, readonly string[]>> = {
  object: ["properties", "required", "additionalProperties", "propertyNames"],
  array: ["items"],
  number: ["minimum", "maximum"],
  integer: ["minimum", "maximum"],
  string: [],
  boolean: [],
  null: [],
}

const isNode = (value: unknown): value is SchemaNode =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isScalar = (type: TypeName): boolean => SCALAR_TYPES.includes(type)

const described = (node: SchemaNode, notes: readonly string[]) => {
  if (notes.length === 0) return node
  const note = notes.join("; ")
  return {
    ...node,
    description:
      typeof node.description === "string" && node.description !== ""
        ? `${node.description} (${note})`
        : `(${note})`,
  }
}

function convert(node: unknown, path: string): SchemaNode {
  if (!isNode(node)) throw new Error(`${path} is not a schema object`)
  if (Array.isArray(node.type)) return convertTypeList(node, path)
  const out: Record<string, unknown> = {}
  const notes: string[] = []
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema") continue
    if (TEXT.has(key)) {
      if (typeof value !== "string") throw new Error(`${path}.${key} is not text`)
      out[key] = value
    } else if (key === "required") {
      if (!Array.isArray(value) || value.some((name) => typeof name !== "string")) {
        throw new Error(`${path}.required is not a list of names`)
      }
      out.required = value
    } else if (ANNOTATIONS.has(key) || key === "type" || key === "enum" || key === "const") {
      out[key] = value
    } else if (key === "properties") {
      if (!isNode(value)) throw new Error(`${path}.properties is not an object`)
      out.properties = Object.fromEntries(
        Object.entries(value).map(([name, child]) => [
          name,
          convert(child, `${path}.properties.${name}`),
        ]),
      )
    } else if (key === "items") {
      out.items = convert(value, `${path}.items`)
    } else if (key === "anyOf") {
      out.oneOf = exclusiveBranches(value, path)
    } else if (key === "additionalProperties") {
      if (typeof value === "boolean") out.additionalProperties = value
      else notes.push(`every value: ${valueType(value, path)}`)
    } else if (key === "propertyNames") {
      if (!isNode(value) || value.type !== "string" || Object.keys(value).length !== 1) {
        throw new Error(`${path}.propertyNames is more than "any string"`)
      }
    } else if (key === "minimum") {
      notes.push(`at least ${String(value)}`)
    } else if (key === "maximum") {
      if (value !== Number.MAX_SAFE_INTEGER) notes.push(`at most ${String(value)}`)
    } else {
      throw new Error(`${path}.${key} is a keyword the conversion does not know`)
    }
  }
  for (const key of Object.keys(out)) {
    if (
      !KEPT.has(key) &&
      !ANNOTATIONS.has(key) &&
      key !== "oneOf" &&
      key !== "additionalProperties"
    ) {
      throw new Error(`${path}.${key} was kept by mistake`)
    }
  }
  return described(out, notes)
}

function convertTypeList(node: SchemaNode, path: string): SchemaNode {
  if (Object.hasOwn(node, "anyOf")) {
    throw new Error(`${path} has both a type list and anyOf`)
  }
  const types = typeNames(node.type, path)
  const [only] = types
  if (types.length === 1 && only !== undefined) return convert({ ...node, type: only }, path)
  const annotations = annotationsOf(node, path)
  const parts = branchesOf(node, types, path)
  const [first, second] = parts
  if (first === undefined) throw new Error(`${path} matches none of its types`)
  if (second === undefined) return convert({ ...first, ...annotations }, path)
  return { ...annotations, oneOf: parts.map((part) => convert(part, path)) }
}

function typeNames(value: unknown, path: string): readonly TypeName[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${path}.type is an empty list of types`)
  }
  const names: TypeName[] = []
  for (const entry of value) {
    const name = TYPE_NAMES.find((known) => known === entry)
    if (name === undefined) {
      throw new Error(
        `${path}.type has a name the conversion does not know: ${JSON.stringify(entry)}`,
      )
    }
    if (names.includes(name)) {
      throw new Error(`${path}.type names ${JSON.stringify(name)} more than once`)
    }
    names.push(name)
  }
  return names.includes("number") ? names.filter((name) => name !== "integer") : names
}

function annotationsOf(node: SchemaNode, path: string): SchemaNode {
  const annotations: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) {
    if (!ANNOTATIONS.has(key)) continue
    if (TEXT.has(key) && typeof value !== "string") throw new Error(`${path}.${key} is not text`)
    annotations[key] = value
  }
  return annotations
}

function branchesOf(
  node: SchemaNode,
  types: readonly TypeName[],
  path: string,
): readonly SchemaNode[] {
  const branches = new Map<TypeName, Record<string, unknown>>()
  for (const type of types) branches.set(type, { type })
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema" || key === "type") continue
    if (ANNOTATIONS.has(key) || key === "enum" || key === "const") continue
    const owners = TYPE_NAMES.filter((type) => KEYWORDS_OF_TYPE[type].includes(key))
    if (owners.length === 0) {
      throw new Error(`${path}.${key} is a keyword the conversion does not know`)
    }
    const matching = types.filter((type) => owners.includes(type))
    if (matching.length === 0) {
      throw new Error(`${path}.${key} needs a type among ${owners.join(", ")}`)
    }
    for (const type of matching) {
      const branch = branches.get(type)
      if (branch !== undefined) branch[key] = value
    }
  }
  return keepMatchingValues(branches, node, path)
}

function keepMatchingValues(
  branches: ReadonlyMap<TypeName, Record<string, unknown>>,
  node: SchemaNode,
  path: string,
): readonly SchemaNode[] {
  const values = Object.hasOwn(node, "enum") ? enumList(node.enum, path) : undefined
  const hasConst = Object.hasOwn(node, "const")
  const kept: SchemaNode[] = []
  for (const [type, branch] of branches) {
    if (values !== undefined) {
      const matching = isScalar(type) ? values.filter((value) => matchesType(value, type)) : []
      if (matching.length === 0) continue
      branch.enum = matching
    }
    if (hasConst && !matchesType(node.const, type)) continue
    if (hasConst) branch.const = node.const
    kept.push(branch)
  }
  return kept
}

function enumList(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${path}.enum is not a list of values`)
  }
  return value
}

function matchesType(value: unknown, type: TypeName): boolean {
  switch (type) {
    case "string":
      return typeof value === "string"
    case "number":
      return typeof value === "number" && Number.isFinite(value)
    case "integer":
      return typeof value === "number" && Number.isInteger(value)
    case "boolean":
      return typeof value === "boolean"
    case "null":
      return value === null
    case "object":
    case "array":
      return false
  }
}

function exclusiveBranches(value: unknown, path: string): readonly SchemaNode[] {
  if (!Array.isArray(value) || value.length < 2) {
    throw new Error(`${path}.anyOf is not a list of at least two schemas`)
  }
  const branches = value.map((branch, index) => convert(branch, `${path}.anyOf[${index}]`))
  const types = branches.map((branch) => branch.type)
  if (types.some((type) => typeof type !== "string") || new Set(types).size !== types.length) {
    throw new Error(`${path}.anyOf has branches that may overlap`)
  }
  return branches
}

function valueType(value: unknown, path: string): string {
  if (!isNode(value) || typeof value.type !== "string" || Object.keys(value).length !== 1) {
    throw new Error(`${path}.additionalProperties is more than a type`)
  }
  return value.type
}

export function toolSchema(
  inputSchema: SchemaNode,
  tool: string,
): SchemaNode & { readonly type: "object" } {
  const converted = convert(inputSchema, tool)
  if (converted.type !== "object") throw new Error(`${tool}'s arguments are not an object`)
  assertSupportedJsonSchema(converted)
  return converted as SchemaNode & { readonly type: "object" }
}
