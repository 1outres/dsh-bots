#!/usr/bin/env node
import { createInterface } from "node:readline"
import { createFakeMcp, createStdioMcp } from "./server.js"

const argument = (name, otherwise) => {
  const at = process.argv.indexOf(`--${name}`)
  return at < 0 ? otherwise : process.argv[at + 1]
}

if (process.argv.includes("--stdio")) {
  const fake = createStdioMcp()
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
  lines.on("line", (line) => {
    if (line.trim() === "") return
    const answer = fake.reply(JSON.parse(line))
    if (answer !== undefined) process.stdout.write(`${JSON.stringify(answer)}\n`)
  })
} else {
  const fake = createFakeMcp({ token: argument("token", undefined) })
  const origin = await fake.listen(Number(argument("port", "3400")), argument("host", "127.0.0.1"))
  console.log(JSON.stringify({ url: fake.url, origin, tools: ["echo", "write-note"] }))
}
