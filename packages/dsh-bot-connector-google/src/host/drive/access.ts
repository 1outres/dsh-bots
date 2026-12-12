import type { drive_v3 } from "@googleapis/drive"
import type { sheets_v4 } from "@googleapis/sheets"
import type { BotConnectorRun } from "@loutres/dsh-bot-core"
import { connectionOf } from "@loutres/dsh-bot-mail"
import type { Google } from "../google"
import { driveFailure } from "./errors"
import type { DriveTransfer } from "./transfer"

export interface DriveAccess {
  readonly drive: drive_v3.Drive
  readonly sheets: sheets_v4.Sheets
  readonly transfer: DriveTransfer
}

export type DriveWork<T> = (access: DriveAccess) => Promise<T>

export function driveCalls(google: Google) {
  return async <T>(run: BotConnectorRun, work: DriveWork<T>): Promise<T> => {
    try {
      return await google.as(connectionOf(run), (apis) =>
        work({ drive: apis.drive, sheets: apis.sheets, transfer: apis.driveTransfer }),
      )
    } catch (error) {
      throw driveFailure(error)
    }
  }
}
