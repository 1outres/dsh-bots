import { SKILL_MANAGE_TOOL } from "./manage"

export const onlySkillManage =
  (refusal: string) =>
  (execution: { readonly name: string }): string | undefined =>
    execution.name === SKILL_MANAGE_TOOL ? undefined : refusal
