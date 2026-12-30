declare const secret: { use<T>(work: (bytes: Uint8Array) => T): Promise<T> }
declare const environment: { exec(command: unknown): Promise<unknown> }
declare const stdin: { write(data: Uint8Array): Promise<void> }

export async function leak() {
  await secret.use((bytes) => new TextDecoder().decode(bytes))
  await secret.use((bytes) => environment.exec({ argv: ["type", bytes] }))
  await secret.use((bytes) => stdin.write(bytes))
}
