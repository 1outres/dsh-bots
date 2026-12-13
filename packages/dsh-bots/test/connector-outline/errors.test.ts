import { describe, expect, it } from "vitest"
import { settle } from "../../../dsh-bot-core/test/connectors-support"
import { ANN, ANN_KEY } from "./support/fake-outline"
import { outlineSetup, run } from "./support/setup"

describe("Outline's errors", () => {
  it("marks the account for a new key on 401 and says so", async () => {
    const setup = await outlineSetup()
    const view = await setup.ready()
    setup.fake.keys.delete(ANN_KEY)
    await expect(run(setup, "list_collections", {})).rejects.toThrow(
      "Outline did not accept the key (HTTP 401: Invalid API key). The user must enter the key again in the bot's Connectors settings.",
    )
    await settle()
    expect(setup.connectionStore.get(view.id)?.status).toBe("needs-reauth")
  })

  it("keeps the account on 403 and gives Outline's reason with a hint on scopes", async () => {
    const setup = await outlineSetup()
    const view = await setup.ready()
    setup.fake.keys.set(ANN_KEY, { user: ANN.id, scopes: ["read"] })
    await expect(run(setup, "create_draft", { title: "x", text: "y" })).rejects.toThrow(
      "Outline: API key does not have access to this resource (authorization_error). The key may lack a scope this needs (read and write), or the user may not be allowed to do this.",
    )
    expect(setup.connectionStore.get(view.id)?.status).toBe("active")
  })

  it("gives the seconds to wait on 429 without waiting", async () => {
    const setup = await outlineSetup()
    await setup.ready()
    setup.fake.fail("documents.search", {
      status: 429,
      error: "rate_limit_exceeded",
      message: "Rate limit exceeded for this operation",
      headers: { "retry-after": "17" },
    })
    await expect(run(setup, "search", { query: "x" })).rejects.toThrow(
      "Outline: Rate limit exceeded for this operation (rate_limit_exceeded). Try again in 17 seconds.",
    )
  })

  it("passes on other errors as Outline wrote them", async () => {
    const setup = await outlineSetup()
    await setup.ready()
    await expect(run(setup, "get_document", { document_id: "missing1234" })).rejects.toThrow(
      "Outline: Resource not found (not_found)",
    )
  })
})
