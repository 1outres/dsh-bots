import type { BotSessionModelRequest } from "../../contract"
import type { BotModelChoice } from "../../shared/models"
import { delegateNamed, missingDelegateMessage } from "../models/delegates"
import type { JobRecord } from "./domain"
import { InvalidScheduleError } from "./timing"

export const MAIN_JOB_MODEL_REFUSAL =
  "model: only a separate job runs on a model of its own; a main job runs in your Main session. Leave out model, or give model: null to remove it"

export function delegateModel(delegates: readonly BotModelChoice[], id: string): BotModelChoice {
  const choice = delegateNamed(delegates, id)
  if (choice === undefined) throw new InvalidScheduleError(missingDelegateMessage(delegates, id))
  return choice
}

export function withFittingModel(job: JobRecord): JobRecord {
  if (job.mode === "main" && job.model !== undefined) {
    throw new InvalidScheduleError(MAIN_JOB_MODEL_REFUSAL)
  }
  return job
}

export function sessionModelOf(job: JobRecord): BotSessionModelRequest {
  return job.model === undefined ? { role: "main" } : { role: "delegate", choice: job.model }
}
