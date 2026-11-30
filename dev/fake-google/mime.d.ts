export function decodeWords(value: string): string

export interface ParsedMime {
  readonly headers: Readonly<Record<string, string>>
  readonly text: string
  readonly html?: string
  readonly alternative: boolean
  readonly attachments: readonly {
    readonly filename: string
    readonly mimeType: string
    readonly disposition: string
    readonly contentId?: string
    readonly data: Buffer
  }[]
}

export function parseMime(raw: string): ParsedMime
