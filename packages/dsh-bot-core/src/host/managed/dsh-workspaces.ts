interface WorkspaceHead {
  readonly id: string
  readonly title: string
  readonly sessionIds: readonly string[]
}

export interface PathWorkspace extends WorkspaceHead {
  readonly path: string
}

export interface EnvironmentWorkspace extends WorkspaceHead {
  readonly defaultEnvironmentId: string
}

export type RegistryWorkspace = PathWorkspace | EnvironmentWorkspace

export interface WorkspaceEnvironments {
  mainDirectory(environmentId: string): string
}

export interface WorkspaceDirectory {
  list(): readonly RegistryWorkspace[]
  readonly environments?: WorkspaceEnvironments
}

export interface WorkspacePlace {
  readonly id: string
  readonly title: string
  readonly path: string
}

function mainDirectoryOf(
  workspace: RegistryWorkspace,
  environments: WorkspaceEnvironments | undefined,
): string {
  if (!("defaultEnvironmentId" in workspace)) return workspace.path
  if (environments === undefined) {
    throw new Error(
      `the DSH Workspace "${workspace.id}" names the environment "${workspace.defaultEnvironmentId}", but workspaceRegistry has no environments`,
    )
  }
  return environments.mainDirectory(workspace.defaultEnvironmentId)
}

export function workspacePlacesOf(registry: WorkspaceDirectory): WorkspacePlace[] {
  return registry.list().map((workspace) => ({
    id: workspace.id,
    title: workspace.title,
    path: mainDirectoryOf(workspace, registry.environments),
  }))
}
