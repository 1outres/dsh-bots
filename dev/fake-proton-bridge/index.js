export { createFakeBridge, PROTO_PATH } from "./bridge.js"
export { runFakeBridge } from "./process.js"

export async function adminCall(adminFile, command, ...args) {
  const { readFileSync } = await import("node:fs")
  const { port } = JSON.parse(readFileSync(adminFile, "utf8"))
  const response = await fetch(`http://127.0.0.1:${port}/`, {
    method: "POST",
    body: JSON.stringify({ command, args }),
  })
  const body = await response.json()
  if (body.error !== undefined) throw new Error(body.error)
  return body.result
}

export function fakeBridgeProgram(options) {
  const main = new URL("./process.js", import.meta.url).href
  return `#!${process.execPath}\nimport(${JSON.stringify(main)}).then((fake) => fake.runFakeBridge(${JSON.stringify(options)}))\n`
}
