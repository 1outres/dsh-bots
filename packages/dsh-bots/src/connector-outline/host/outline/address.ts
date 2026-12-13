export function signedAddress(server: string, address: string): URL {
  if (address.startsWith("/") && !address.startsWith("//")) return new URL(`${server}${address}`)
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new Error(`Outline gave an address that is not a URL: ${address}`)
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`Outline gave an address that is not http or https: ${url.protocol}`)
  }
  return url
}
