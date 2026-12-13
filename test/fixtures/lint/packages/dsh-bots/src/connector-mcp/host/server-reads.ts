declare const servers: {
  get(key: string): { readonly id: string } | undefined
  entries(): Iterable<[string, { readonly id: string }]>
}

export function ids(): string[] {
  return [...servers.entries()].map(([id]) => id)
}
