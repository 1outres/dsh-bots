import type { BotChannelOption } from "@loutres/dsh-bot-core"
import type { MatrixApi, MatrixMember } from "../matrix"
import { encodeBase64 } from "./base64"

export async function imageOf(
  api: Pick<MatrixApi, "thumbnail">,
  mxc: string | undefined,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (mxc === undefined || !mxc.startsWith("mxc://")) return undefined
  const media = await api.thumbnail(mxc, 64, signal).catch(() => undefined)
  if (media === undefined || !/^image\/(png|jpeg|gif|webp)$/.test(media.contentType))
    return undefined
  return `data:${media.contentType};base64,${encodeBase64(media.data)}`
}

export async function personOf(
  api: Pick<MatrixApi, "thumbnail">,
  member: Pick<MatrixMember, "userId" | "displayName" | "avatarUrl">,
  signal: AbortSignal,
): Promise<BotChannelOption> {
  const image = await imageOf(api, member.avatarUrl, signal)
  return {
    value: member.userId,
    label: { en: member.displayName ?? member.userId },
    detail: { en: member.userId },
    ...(image === undefined ? {} : { image }),
  }
}
