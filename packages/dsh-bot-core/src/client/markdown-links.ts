const SAFE_URL = /^(https?:|mailto:)/i

const SAFE_IMAGE = /^https?:/i

export function safeHref(url: string): string | undefined {
  const trimmed = url.trim()
  return SAFE_URL.test(trimmed) ? trimmed : undefined
}

export function safeImageSrc(url: string): string | undefined {
  const trimmed = url.trim()
  return SAFE_IMAGE.test(trimmed) ? trimmed : undefined
}
