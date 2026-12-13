import { writeFile } from "node:fs/promises"

export const place = (path: string, binary: Uint8Array) => writeFile(path, binary, { mode: 0o700 })
