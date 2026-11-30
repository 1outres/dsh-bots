declare const services: { storageDomain: { open(spec: string): Promise<unknown> } }

export async function open() {
  return services.storageDomain.open("dsh_bots")
}
