declare const services: { storageDomain: { open(spec: string): Promise<{ close(): Promise<void> }> } }
declare const storage: { open<D>(open: () => Promise<D>): Promise<D> }

export async function open() {
  return storage.open(() => services.storageDomain.open("dsh_bots"))
}
