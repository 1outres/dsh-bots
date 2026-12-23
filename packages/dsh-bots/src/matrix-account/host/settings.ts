import type {
  BotChannelCheck,
  BotChannelInspection,
  BotChannelOption,
  BotChannelOptions,
  BotChannelOptionsRequest,
  BotChannelSettingsRequest,
  BotChannelText,
} from "@loutres/dsh-bot-core"
import {
  DM_HOME,
  HOME_SOURCE,
  type HomeRecords,
  HomeserverRefusal,
  imageOf,
  isMatrixError,
  type MatrixApi,
  MIN_VERSION,
  matrixTo,
  OWNERS_SOURCE,
  personOf,
  supportsVersion,
} from "../../matrix"
import type { MatrixAccountSettings } from "./fields"
import { ACCOUNT_TAKEN } from "./identity"
import { accountRooms } from "./rooms"
import type { AccountSeats } from "./seats"
import { type AccountSessions, LOGIN_REFUSED } from "./sessions"

export interface AccountQueriesDeps {
  readonly sessions: AccountSessions
  readonly seats: AccountSeats
  readonly homes: HomeRecords
}

type Request = BotChannelSettingsRequest<MatrixAccountSettings, unknown>
type OptionsRequest = BotChannelOptionsRequest<MatrixAccountSettings, unknown>

const MAX_ROOMS = 200
const MAX_PEOPLE = 50
const MAX_IMAGES = 20

const refuse = (reason: BotChannelText): BotChannelCheck => ({ ok: false, reason })

const NOT_IN_ROOM: BotChannelText = {
  en: "The account is not in this room; invite it first.",
  ja: "このアカウントは部屋にいません。先に招待してください。",
}

export function accountProblem(error: unknown): BotChannelText {
  if (error instanceof HomeserverRefusal) return error.reason
  if (isMatrixError(error, "token")) return LOGIN_REFUSED
  const message = error instanceof Error ? error.message : String(error)
  return {
    en: `The homeserver could not be asked: ${message}`,
    ja: `homeserver に問い合わせられませんでした: ${message}`,
  }
}

function plainHttpWarning(homeserver: string): BotChannelText[] {
  if (!homeserver.startsWith("http://")) return []
  const { hostname } = new URL(homeserver)
  if (hostname === "localhost" || hostname === "[::1]" || hostname.startsWith("127.")) return []
  return [
    {
      en: "The homeserver URL is http, so the password or token and every message are sent unencrypted.",
      ja: "homeserver の URL が http なので、パスワードやトークンと発言が暗号化されずに送られます。",
    },
  ]
}

export function createAccountQueries(deps: AccountQueriesDeps) {
  const open = (request: Request) =>
    deps.sessions.open(request.settings, request.bot?.id, request.signal)

  const homeOptions = async (request: OptionsRequest): Promise<BotChannelOptions> => {
    const api = await open(request)
    const rooms = (await accountRooms(api, request.settings.user, request.signal))
      .filter((room) => !room.encrypted)
      .slice(0, MAX_ROOMS)
    const options = await Promise.all(
      rooms.map(async (room, index): Promise<BotChannelOption> => {
        const image =
          index < MAX_IMAGES ? await imageOf(api, room.avatarUrl, request.signal) : undefined
        const count = room.members === undefined ? "" : ` · ${room.members}`
        return {
          value: room.roomId,
          label: { en: room.name },
          detail:
            room.membership === "join"
              ? {
                  en: `Joined${count === "" ? "" : `${count} people`}`,
                  ja: `参加中${count === "" ? "" : `${count} 人`}`,
                }
              : {
                  en: `Invited by ${room.inviter ?? "someone"}`,
                  ja: `${room.inviter ?? "だれか"} から招待`,
                },
          ...(image === undefined ? {} : { image }),
        }
      }),
    )
    return {
      state: "ready",
      options: [
        {
          value: DM_HOME,
          label: { en: "Direct chat", ja: "ダイレクトチャット" },
          detail: {
            en: "The bot makes a new unencrypted chat with its one owner",
            ja: "オーナー 1 人との、暗号化しない新しいチャットをボットが作ります",
          },
        },
        ...options,
      ],
      suggested: [DM_HOME],
    }
  }

  const peopleIn = async (api: MatrixApi, request: OptionsRequest) => {
    const { home, approvers, user } = request.settings
    if (home !== "" && home !== DM_HOME) {
      return (await api.members(home, request.signal)).filter(
        (member) => member.membership === "join" || member.membership === "invite",
      )
    }
    const rooms = await accountRooms(api, user, request.signal)
    const ids = [...new Set([...approvers, ...rooms.flatMap((room) => room.people)])]
    return Promise.all(
      ids.slice(0, MAX_PEOPLE).map(async (userId) => ({
        userId,
        ...(await api.profile(userId, request.signal).catch(() => undefined)),
      })),
    )
  }

  const ownerOptions = async (request: OptionsRequest): Promise<BotChannelOptions> => {
    const api = await open(request)
    let people: Awaited<ReturnType<typeof peopleIn>>
    try {
      people = await peopleIn(api, request)
    } catch (error) {
      if (isMatrixError(error, "forbidden") || isMatrixError(error, "not-found"))
        return { state: "unavailable", reason: NOT_IN_ROOM }
      throw error
    }
    const others = people.filter((person) => person.userId !== request.settings.user)
    const options = await Promise.all(
      others.slice(0, MAX_ROOMS).map((person, index) =>
        personOf(
          api,
          index < MAX_IMAGES
            ? person
            : {
                userId: person.userId,
                ...(person.displayName === undefined ? {} : { displayName: person.displayName }),
              },
          request.signal,
        ),
      ),
    )
    return { state: "ready", options, suggested: [] }
  }

  const checkRoom = async (api: MatrixApi, request: Request): Promise<BotChannelCheck> => {
    const { home, approvers, user } = request.settings
    const encrypted: BotChannelText = {
      en: "This room is encrypted; an encrypted room cannot be the home.",
      ja: "この部屋は暗号化されています。暗号化された部屋はホームにできません。",
    }
    if (!(await api.joinedRooms(request.signal)).includes(home)) {
      const invited = (await accountRooms(api, user, request.signal)).find(
        (room) => room.roomId === home,
      )
      if (invited === undefined) return refuse(NOT_IN_ROOM)
      return invited.encrypted ? refuse(encrypted) : { ok: true }
    }
    if ((await api.state(home, "m.room.encryption", "", request.signal)) !== undefined)
      return refuse(encrypted)
    const present = new Set(
      (await api.members(home, request.signal))
        .filter((member) => member.membership === "join" || member.membership === "invite")
        .map((member) => member.userId),
    )
    const missing = approvers.find((owner) => !present.has(owner))
    return missing === undefined
      ? { ok: true }
      : refuse({
          en: `${missing} is not a member of this room.`,
          ja: `${missing} はこの部屋のメンバーではありません。`,
        })
  }

  return {
    async options(request: OptionsRequest): Promise<BotChannelOptions> {
      if (request.settings.user === "") {
        return {
          state: "unavailable",
          reason: { en: "Enter the account first.", ja: "先にアカウントを入れてください。" },
        }
      }
      try {
        if (request.source === HOME_SOURCE) return await homeOptions(request)
        if (request.source === OWNERS_SOURCE) return await ownerOptions(request)
      } catch (error) {
        return { state: "unavailable", reason: accountProblem(error) }
      }
      return { state: "unavailable", reason: { en: `no source "${request.source}"` } }
    },

    async check(request: Request): Promise<BotChannelCheck> {
      const { user, home, approvers } = request.settings
      if (approvers.includes(user)) {
        return refuse({
          en: `${user} is the account the bot itself uses, so the bot would never see its messages. Choose the account you write from as the owner.`,
          ja: `${user} はボット自身が使うアカウントなので、その発言はボットに届きません。オーナーには、あなたが発言に使う別のアカウントを選んでください。`,
        })
      }
      if (home === DM_HOME && approvers.length !== 1) {
        return refuse({
          en: "A direct chat has exactly one owner.",
          ja: "ダイレクトチャットのオーナーはちょうど 1 人です。",
        })
      }
      const holder = deps.seats.holder(user)
      if (holder !== undefined && holder !== request.bot?.id) return refuse(ACCOUNT_TAKEN)
      try {
        const api = await open(request)
        if (!supportsVersion(await api.versions(request.signal))) {
          return refuse({
            en: `The homeserver speaks no Client-Server API version from ${MIN_VERSION} (authenticated media).`,
            ja: `homeserver が Client-Server API の ${MIN_VERSION} 以上（認証付きメディア）に対応していません。`,
          })
        }
        return home === DM_HOME ? { ok: true } : await checkRoom(api, request)
      } catch (error) {
        return refuse(accountProblem(error))
      }
    },

    async inspect(request: Request): Promise<BotChannelInspection> {
      const { user, homeserver, home, approvers, password, accessToken } = request.settings
      const warnings = plainHttpWarning(homeserver)
      if (user === "" || (password === "" && accessToken === ""))
        return { state: "ready", links: [], warnings }
      try {
        const api = await open(request)
        const [owner] = approvers
        if (home === DM_HOME && owner !== undefined) {
          if ((await api.profile(owner, request.signal)) === undefined) {
            warnings.push({
              en: `The homeserver shows no profile of ${owner}. Check the user id if the invitation does not arrive.`,
              ja: `homeserver から ${owner} のプロフィールが見えません。招待が届かないときはユーザー ID を確かめてください。`,
            })
          }
        }
        const dm = request.bot === undefined ? undefined : deps.homes.get(request.bot.id)
        return {
          state: "ready",
          account: user,
          links:
            home === DM_HOME && dm !== undefined && dm.owner === owner
              ? [
                  {
                    label: { en: "Open the direct chat", ja: "ダイレクトチャットを開く" },
                    url: matrixTo(dm.roomId),
                  },
                ]
              : [],
          warnings,
        }
      } catch (error) {
        return { state: "unavailable", reason: accountProblem(error) }
      }
    },
  }
}
