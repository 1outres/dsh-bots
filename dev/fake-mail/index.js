import { readFileSync } from "node:fs"
import { createFakeImap } from "./imap.js"
import { createFakeSmtp } from "./smtp.js"
import { BRIDGE_FOLDERS, createMailStore } from "./store.js"

export { BRIDGE_FOLDERS, createFakeImap, createFakeSmtp, createMailStore }

const read = (name) => readFileSync(new URL(`./certificates/${name}`, import.meta.url), "utf8")

export const TEST_CERTIFICATE = read("server-cert.pem")
export const TEST_KEY = read("server-key.pem")
export const OTHER_CERTIFICATE = read("other-cert.pem")
export const OTHER_KEY = read("other-key.pem")

export function createFakeMail(options = {}) {
  const store =
    options.store ?? createMailStore({ mode: options.mode, ...(options.storeOptions ?? {}) })
  for (const user of options.users ?? []) store.addUser(user)
  const certificate = options.certificate ?? TEST_CERTIFICATE
  const key = options.key ?? TEST_KEY
  const imap = createFakeImap({
    store,
    certificate,
    key,
    tls: options.tls,
    withoutCapabilities: options.withoutCapabilities,
  })
  const smtp = createFakeSmtp({
    store,
    certificate,
    key,
    tls: options.tls,
    savesSent: options.savesSent,
  })
  const ports = { imap: 0, smtp: 0 }
  return {
    store,
    certificate,
    ports,
    clientIds: imap.clientIds,
    commands: imap.commands,
    submissions: store.submissions,
    async listen(host = "127.0.0.1") {
      ports.imap = await imap.listen(0, host)
      ports.smtp = await smtp.listen(0, host)
      return ports
    },
    deliver: (username, raw, deliverOptions) => store.deliver(username, raw, deliverOptions),
    deliverExternal: (username, raw, deliverOptions) =>
      store.deliverExternal(username, raw, deliverOptions),
    deliverInternal: (username, raw, deliverOptions) =>
      store.deliverInternal(username, raw, deliverOptions),
    resetUidValidity: (username, folder) => store.resetUidValidity(username, folder),
    refuse: (command, text) => imap.refuse(command, text),
    allow: (command) => imap.allow(command),
    onSubmission: (listener) => store.onSubmission(listener),
    async close() {
      await Promise.all([imap.close(), smtp.close()])
    },
  }
}
