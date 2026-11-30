import {
  createStorageLifetime,
  type OperationLock,
  type WriteQueue,
} from "../../src/host/storage/lifetime"

export const writeQueue = (): WriteQueue => createStorageLifetime().queue()

export const operationLock = (): OperationLock => createStorageLifetime().lock()
