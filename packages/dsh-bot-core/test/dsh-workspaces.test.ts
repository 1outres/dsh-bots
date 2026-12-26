import { describe, expect, it } from "vitest"
import { workspacePlacesOf } from "../src/host/managed/dsh-workspaces"

const site = { id: "w1", title: "Site", sessionIds: [] }

describe("the directory of a DSH Workspace", () => {
  it("is the Workspace's path up to DSH 0.3", () => {
    expect(workspacePlacesOf({ list: () => [{ ...site, path: "/src/site" }] })).toEqual([
      { id: "w1", title: "Site", path: "/src/site" },
    ])
  })

  it("is the main directory of its environment since DSH 0.4, whose Workspaces have getters", () => {
    class Workspace {
      get id() {
        return "w1"
      }
      get title() {
        return "Site"
      }
      get sessionIds() {
        return []
      }
      get defaultEnvironmentId() {
        return "e1"
      }
    }
    const environments = { mainDirectory: (id: string) => `/environments/${id}` }
    expect(workspacePlacesOf({ list: () => [new Workspace()], environments })).toEqual([
      { id: "w1", title: "Site", path: "/environments/e1" },
    ])
  })

  it("fails when the registry has no environments for a Workspace that names one", () => {
    const registry = { list: () => [{ ...site, defaultEnvironmentId: "e1" }] }
    expect(() => workspacePlacesOf(registry)).toThrow(
      'the DSH Workspace "w1" names the environment "e1", but workspaceRegistry has no environments',
    )
  })
})
