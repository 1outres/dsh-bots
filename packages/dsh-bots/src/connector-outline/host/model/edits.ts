import type { EditMode } from "../outline/client"

export interface EditArguments {
  readonly title?: string
  readonly text?: string
  readonly edit_mode?: EditMode
  readonly find_text?: string
}

export type Edit =
  | { readonly kind: "title"; readonly title: string }
  | {
      readonly kind: "body"
      readonly title?: string
      readonly text: string
      readonly mode: Exclude<EditMode, "patch">
    }
  | {
      readonly kind: "patch"
      readonly title?: string
      readonly text: string
      readonly findText: string
    }

export function editOf(args: EditArguments): Edit {
  const mode = args.edit_mode ?? "replace"
  const title = args.title === undefined ? {} : { title: args.title }
  if (args.find_text !== undefined && mode !== "patch") {
    throw new Error("find_text is only for edit_mode patch")
  }
  if (args.text === undefined) {
    if (args.edit_mode !== undefined) throw new Error(`edit_mode ${mode} needs text`)
    if (args.title === undefined) throw new Error("give text, title or both")
    return { kind: "title", title: args.title }
  }
  switch (mode) {
    case "patch":
      if (args.find_text === undefined || args.find_text === "") {
        throw new Error("edit_mode patch needs find_text")
      }
      return { kind: "patch", ...title, text: args.text, findText: args.find_text }
    case "replace":
    case "append":
    case "prepend":
      return { kind: "body", ...title, text: args.text, mode }
  }
}

export function editRequest(edit: Edit) {
  switch (edit.kind) {
    case "title":
      return { title: edit.title }
    case "body":
      return { title: edit.title, text: edit.text, editMode: edit.mode }
    case "patch":
      return {
        title: edit.title,
        text: edit.text,
        editMode: "patch" as const,
        findText: edit.findText,
      }
  }
}

function bodyText(mode: Exclude<EditMode, "patch">): string {
  switch (mode) {
    case "replace":
      return "replace the whole text"
    case "append":
      return "append the text"
    case "prepend":
      return "put the text at the start"
  }
}

export function editText(edit: Edit): string {
  switch (edit.kind) {
    case "title":
      return "change the title only"
    case "body":
      return bodyText(edit.mode)
    case "patch":
      return "replace the found text"
  }
}
