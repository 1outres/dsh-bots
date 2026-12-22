import { describe, expect, it } from "vitest"
import { environmentProblemText } from "../src/client/environment/labels"
import { VM_HOST_EN, VM_HOST_JA } from "../src/client/i18n-vm-host"
import type { EnvironmentKeeper } from "../src/host/environment"
import { createInitialSpecs } from "../src/host/environment-spec/initial"
import { EnvironmentHostProblemError } from "../src/shared/environment-host"
import { translateWith } from "./support/client"

const problem = {
  scope: "placement",
  code: "placement-none",
  message: "no VM host is chosen",
  fix: { kind: "choose-host" },
} as const

describe("a bot environment that is not ready", () => {
  it("keeps the VM host problem so the screen can show it in its language", async () => {
    const environment: Pick<EnvironmentKeeper, "current"> = {
      current: () =>
        ({
          capacity: (async () => {
            throw new EnvironmentHostProblemError(problem)
          }) as never,
        }) as never,
    }
    const specs = createInitialSpecs({ environment })
    expect(await specs.capacity("b")).toEqual({
      status: "unavailable",
      reason: "no VM host is chosen",
      problem,
    })
  })

  it("names the problem in English and Japanese", () => {
    expect(environmentProblemText(translateWith(VM_HOST_EN), problem)).toBe("No VM host is chosen")
    expect(environmentProblemText(translateWith(VM_HOST_JA), problem)).toBe(
      "VM ホストが選ばれていません",
    )
  })
})
