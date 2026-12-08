const NOT_ALLOWED = /[,.?;|\s/]/
const MAX_LENGTH = 255

export function wikiTitle(value: string): string {
  if (value === "") throw new Error("a Redmine wiki page title is needed")
  if (value.length > MAX_LENGTH) {
    throw new Error(`a Redmine wiki page title has at most ${MAX_LENGTH} characters`)
  }
  if (NOT_ALLOWED.test(value)) {
    throw new Error(
      "a Redmine wiki page title cannot hold , . / ? ; | or a space; write _ in place of a space",
    )
  }
  return value
}
