export interface HeadlineFacts {
  readonly from?: string
  readonly subject?: string
  readonly date?: string
}

export function htmlText(html: string): string {
  return html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
}

export function headline(message: HeadlineFacts): string {
  return [
    `From: ${message.from ?? "(unknown)"}`,
    `Subject: ${message.subject ?? "(no subject)"}`,
    ...(message.date === undefined ? [] : [`Date: ${message.date}`]),
  ].join(" · ")
}
