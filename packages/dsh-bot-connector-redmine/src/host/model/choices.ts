import { accessOf, type RedmineRun } from "../access"
import type { ChoiceGroup } from "../redmine/client"

export async function choiceName(
  run: RedmineRun,
  kind: ChoiceGroup,
  id: number,
  project?: string,
): Promise<string> {
  const choices = await accessOf(run).client.choices(kind, project, run.signal)
  return choices.find((choice) => choice.id === id)?.name ?? `id ${id}`
}

export async function memberName(run: RedmineRun, projectId: number, id: number): Promise<string> {
  const page = await accessOf(run).client.memberships(
    String(projectId),
    { limit: 100, offset: 0 },
    run.signal,
  )
  const found = page.items.find((membership) => (membership.user ?? membership.group)?.id === id)
  return (found?.user ?? found?.group)?.name ?? `user ${id}`
}

export async function versionName(run: RedmineRun, projectId: number, id: number): Promise<string> {
  const versions = await accessOf(run).client.versions(String(projectId), run.signal)
  return versions.find((version) => version.id === id)?.name ?? `version ${id}`
}
