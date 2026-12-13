const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const LINK = /\/api\/attachments\.redirect\?([^#]*)/

export function attachmentIdOf(argument: string): string {
  if (ID.test(argument)) return argument
  const query = LINK.exec(argument)?.[1]
  const id = query === undefined ? null : new URLSearchParams(query).get("id")
  if (id !== null && ID.test(id)) return id
  throw new Error(`${argument} is not an attachment id or an /api/attachments.redirect?id=… link`)
}
