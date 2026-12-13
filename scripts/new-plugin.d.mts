export function titleOf(name: string): string

export function withRowExports(
  exports: Readonly<Record<string, string>>,
  name: string,
): Record<string, string>

export function createPlugin(
  root: string,
  name: string,
): Promise<{ rowId: string; rowName: string }>
