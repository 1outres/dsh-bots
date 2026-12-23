import { isMatrixError, MatrixError, type MatrixSignIn } from "../matrix"
import type { Scheduler } from "../ports"
import { type MatrixFetch, requestJson } from "./http"
import { loginSchema, wellKnownSchema } from "./schemas"

export interface MatrixSignInDeps {
  readonly fetch: MatrixFetch
  readonly scheduler: Scheduler
}

const HTTPS_ORIGIN = /^https:\/\/[^\s/?#@]+(?:\/[^\s?#]*)?$/

export function createMatrixSignIn(deps: MatrixSignInDeps): MatrixSignIn {
  return {
    async login(login, signal) {
      let body: unknown
      try {
        body = await requestJson(
          { ...deps, homeserver: login.homeserver },
          {
            method: "POST",
            path: "/_matrix/client/v3/login",
            authenticated: false,
            json: {
              type: "m.login.password",
              identifier: { type: "m.id.user", user: login.userId },
              password: login.password,
              device_id: login.deviceId,
              initial_device_display_name: login.deviceName,
            },
            signal,
          },
        )
      } catch (error) {
        if (isMatrixError(error, "forbidden")) {
          throw new MatrixError("token", error.message, error.status, error.errcode)
        }
        throw error
      }
      const answer = loginSchema.safeParse(body)
      if (!answer.success) {
        throw new MatrixError("rejected", "the homeserver sent an unexpected answer to the login")
      }
      return { userId: answer.data.user_id, token: answer.data.access_token }
    },
    async discover(serverName, signal) {
      let body: unknown
      try {
        body = await requestJson(
          { ...deps, homeserver: `https://${serverName}` },
          { method: "GET", path: "/.well-known/matrix/client", authenticated: false, signal },
        )
      } catch (error) {
        if (error instanceof MatrixError) return undefined
        throw error
      }
      const answer = wellKnownSchema.safeParse(body)
      if (!answer.success) return undefined
      const url = answer.data["m.homeserver"].base_url
      return HTTPS_ORIGIN.test(url) ? url : undefined
    },
  }
}
