#!/usr/bin/env node
import { connectBrowser, parseEndpoint } from "./cdp.mjs"
import { openChannel } from "./channel.mjs"
import { attachTargets, checkMark, findMarked, PageError, unmark, webOrigin } from "./page.mjs"

const ATTRIBUTE = "data-dsh-keys"
const TYPES = ["keyDown", "rawKeyDown", "keyUp"]
const CODE = /^[A-Za-z0-9]{1,24}$/
const KEY = /^[\x20-\x7e]{1,16}$/
const FIELDS = ["type", "key", "code", "keyCode", "location", "modifiers", "text"]
const MAX_EVENTS = 10
const MAX_TEXT = 8

function checkEvent(event) {
  if (typeof event !== "object" || event === null || Array.isArray(event)) {
    throw new PageError("protocol")
  }
  for (const field of Object.keys(event)) {
    if (!FIELDS.includes(field)) throw new PageError("protocol")
  }
  const { type, key, code, keyCode, location, modifiers, text } = event
  if (!TYPES.includes(type)) throw new PageError("protocol")
  if (typeof key !== "string" || !KEY.test(key)) throw new PageError("protocol")
  if (typeof code !== "string" || !CODE.test(code)) throw new PageError("protocol")
  if (!Number.isInteger(keyCode) || keyCode < 0 || keyCode > 255) throw new PageError("protocol")
  if (!Number.isInteger(location) || location < 0 || location > 3) throw new PageError("protocol")
  if (!Number.isInteger(modifiers) || modifiers < 0 || modifiers > 15) {
    throw new PageError("protocol")
  }
  if (type === "keyUp") {
    if (text !== undefined) throw new PageError("protocol")
  } else if (typeof text !== "string" || text.length > MAX_TEXT) {
    throw new PageError("protocol")
  }
  return { type, key, code, keyCode, location, modifiers, text }
}

function checkStep(line) {
  const keys = Object.keys(line)
  if (keys.length !== 1) throw new PageError("protocol")
  if (line.finish === true) return { finish: true }
  if (line.press === undefined) throw new PageError("protocol")
  const events = line.press?.events
  if (!Array.isArray(events) || events.length === 0 || events.length > MAX_EVENTS) {
    throw new PageError("protocol")
  }
  return { finish: false, events: events.map(checkEvent) }
}

function dispatch(cdp, sessionId, event) {
  const params = {
    type: event.type,
    key: event.key,
    code: event.code,
    location: event.location,
    modifiers: event.modifiers,
    windowsVirtualKeyCode: event.keyCode,
    nativeVirtualKeyCode: event.keyCode,
    isKeypad: event.location === 3,
  }
  if (event.text !== undefined) {
    params.text = event.text
    params.unmodifiedText = event.text
  }
  return cdp.call("Input.dispatchKeyEvent", params, sessionId)
}

async function main() {
  const channel = openChannel()
  const request = await channel.line()
  if (request === undefined) throw new PageError("protocol")
  const mark = checkMark(request.mark)
  let cdp
  try {
    cdp = await connectBrowser(parseEndpoint(request.devtools))
  } catch {
    throw new PageError("devtools")
  }
  let node
  let count = 0
  try {
    const tab = await findMarked(cdp, await attachTargets(cdp, ["page"]), {
      attribute: ATTRIBUTE,
      mark,
      mainFrameOnly: true,
    })
    node = tab
    await unmark(cdp, tab, ATTRIBUTE)
    node = undefined
    const origin = webOrigin(tab.origin)
    channel.reply({ located: { origin } })
    for (;;) {
      const line = await channel.line()
      if (line === undefined) throw new PageError("protocol")
      const step = checkStep(line)
      if (step.finish) {
        channel.reply({ done: { count } })
        return
      }
      for (const event of step.events) await dispatch(cdp, tab.sessionId, event)
      count += 1
    }
  } finally {
    if (node !== undefined) await unmark(cdp, node, ATTRIBUTE).catch(() => {})
    cdp.close()
  }
}

main().then(
  () => process.exit(0),
  (error) => {
    process.stdout.write(
      `${JSON.stringify({ error: error instanceof PageError ? error.code : "failed" })}\n`,
    )
    process.exit(1)
  },
)
