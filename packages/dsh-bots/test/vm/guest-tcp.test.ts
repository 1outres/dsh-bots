import { describe, expect, it } from "vitest"
import { environmentRows, GUEST_TCP_PLUGIN, ISOLATED_SERVICES } from "../../src/vm/host/rows"

describe("the guest-tcp row", () => {
  it("is an isolated service with its own row", () => {
    expect(ISOLATED_SERVICES).toContain("guestTcp")
    const rows = environmentRows(
      {
        hostAliasPrefix: "bot-",
        workspace: "/home/bot",
        guestNode: "/usr/bin/node",
        helper: "/usr/lib/dsh/helper.js",
        helperHash: "0".repeat(64),
        ptcBootstrap: "/usr/lib/dsh/bootstrap.js",
        ptcBootstrapHash: "1".repeat(64),
        programImages: "/home/bot/.cache/dsh-bots/program-images",
        ptcTimeoutMs: 1000,
        ptcMaxTimeoutMs: 2000,
        requestTimeoutMs: 1000,
        sshConfigDir: "/home/dsh/.ssh",
      },
      { id: "a", toolExecution: "native" } as never,
    )
    expect(rows).toContainEqual({ id: "env-guest-tcp", name: GUEST_TCP_PLUGIN })
    expect(GUEST_TCP_PLUGIN).toBe("@loutres/dsh-bots/vm/guest-tcp")
    const index = rows.findIndex((row) => row.id === "env-guest-tcp")
    expect(rows[index - 1]?.id).toBe("env-sandbox-policy")
    expect(rows[index + 1]?.id).toBe("env-fs")
    expect(rows[0]?.id).toBe("env-ssh")
  })
})
